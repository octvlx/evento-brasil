import "server-only";
import { createHmac } from "node:crypto";
import { z } from "zod";
import type { Db } from "../db";
import { safeEqual } from "../crypto";
import { env } from "../env";
import { AppError } from "../errors";
import {
  getMercadoPagoAccessToken,
  getMercadoPagoAccessTokenForUser,
} from "./mercadopago-oauth";
import {
  PIX_VALIDITY_MINUTES,
  PaymentNotStartedError,
  PaymentNotYetFoundError,
  ProviderRejectedError,
  type CreatePaymentInput,
  type CreatedPayment,
  type PaymentProviderAdapter,
  type ProviderPaymentSnapshot,
  type ProviderPaymentStatus,
  type RefundResult,
  type WebhookRequest,
  type WebhookVerification,
} from "./types";

const API = "https://api.mercadopago.com";
const providerError = () =>
  new AppError("PROVIDER_ERROR", "Não foi possível concluir a operação com o Mercado Pago.");
function providerDiagnostic(
  phase: string,
  details: Record<string, string | number | undefined>,
) {
  // Uma linha de texto: o log de desenvolvimento do Next serializa objetos como "{}".
  console.warn(`[mercadopago] ${JSON.stringify({ phase, ...details })}`);
}
/**
 * Falha sem resposta de erro HTTP (dado nosso ausente ou resposta 200 em formato
 * inesperado): registra QUAL passo falhou, sem dados do provedor, e devolve o erro genérico.
 */
function lookupFailure(step: string, details: Record<string, string | number | undefined> = {}) {
  providerDiagnostic("lookup_failed", { step, ...details });
  return providerError();
}
/**
 * Formato de um aviso recusado, para identificar variantes do Mercado Pago: só os NOMES
 * dos parâmetros e se os cabeçalhos vieram (nunca valores, ids ou assinatura).
 */
export function webhookShape(url: URL, signature: string | null, requestId: string | null) {
  const names = [...new Set([...url.searchParams.keys()].map((k) => safeDiagnosticCode(k) ?? "?"))].sort().slice(0, 10);
  return JSON.stringify({ params: names.join(",") || "-", signature: Boolean(signature), requestId: Boolean(requestId) });
}
function safeDiagnosticCode(value: string | number | undefined) {
  const text = value === undefined ? undefined : String(value);
  return text && /^[A-Za-z0-9_.-]{1,80}$/.test(text) ? text : undefined;
}
const methodsSchema = z.array(z.object({ id: z.string(), payment_type_id: z.string().optional() }));
type SellerMethod = z.infer<typeof methodsSchema>[number];

/**
 * Métodos do Mercado Pago aceitos para o método escolhido no site: PIX → só PIX (gerado
 * aqui no site, sem Checkout Pro);
 * cartão → crédito (parcelas até `MERCADO_PAGO_MAX_INSTALLMENTS`), débito e pré-pago. Boleto fica de fora (compensação
 * de dias não cabe na reserva).
 * O saldo em conta (`account_money`) não pode ser excluído e sempre aparece.
 */
export const CARD_PAYMENT_TYPES = ["credit_card", "debit_card", "prepaid_card"] as const;
export function allowedCheckoutMethods(methods: SellerMethod[], method: "PIX" | "CREDIT_CARD") {
  return methods.filter((m) =>
    method === "PIX" ? m.id === "pix" : (CARD_PAYMENT_TYPES as readonly string[]).includes(m.payment_type_id ?? ""),
  );
}

/**
 * Exclusões da preferência para que só os métodos permitidos apareçam.
 * - A mesma bandeira aparece com tipos diferentes (ex.: `master` crédito e `master`
 *   pré-pago): excluir o id `master` bloquearia o crédito também. Por isso a bandeira
 *   só é excluída quando nenhuma variante dela é permitida, e o tipo indesejado
 *   (pré-pago, débito, boleto…) é excluído por `excluded_payment_types`.
 * - O Mercado Pago recusa a preferência (400 "account_money cannot be excluded")
 *   se o saldo em conta for excluído: ele fica sempre disponível.
 */
export function checkoutExclusions(methods: SellerMethod[], allowed: SellerMethod[]) {
  const allowedIds = new Set(allowed.map((method) => method.id));
  const allowedTypes = new Set(allowed.map((method) => method.payment_type_id));
  const ids = new Set(methods.map((method) => method.id).filter((id) => !allowedIds.has(id) && id !== "account_money"));
  const types = new Set(
    methods
      .map((method) => method.payment_type_id)
      .filter((type): type is string => !!type && !allowedTypes.has(type) && type !== "account_money"),
  );
  return {
    excluded_payment_methods: [...ids].map((id) => ({ id })),
    excluded_payment_types: [...types].map((id) => ({ id })),
  };
}

/** Máximo de parcelas oferecido no cartão de crédito (1 = só à vista). */
export function checkoutMaxInstallments() {
  return env().MERCADO_PAGO_MAX_INSTALLMENTS;
}

/**
 * Para a tela do organizador: o que a conta conectada consegue receber pelo checkout?
 * Só leitura. null = não foi possível verificar agora (sem conta, rede, resposta inválida).
 */
export async function sellerCheckoutReadiness(db: Db, organizationId: string): Promise<{ pix: boolean; card: boolean } | null> {
  try {
    const token = await getMercadoPagoAccessToken(db, organizationId, { newCharge: true });
    const methods = methodsSchema.safeParse(await requestJson("/v1/payment_methods", token));
    if (!methods.success) return null;
    return {
      pix: allowedCheckoutMethods(methods.data, "PIX").length > 0,
      card: allowedCheckoutMethods(methods.data, "CREDIT_CARD").length > 0,
    };
  } catch {
    return null;
  }
}
const amount = (cents: number) => Number((cents / 100).toFixed(2));
const cents = (value: number) => Math.round(value * 100);
/** Folga sobre o mínimo do Mercado Pago: a conferência da conta roda antes de criar o PIX. */
const PIX_VALIDITY_MARGIN_MS = 60_000;
/** Data no formato documentado (`yyyy-MM-ddTHH:mm:ss.SSS-03:00`), no horário de Brasília. */
const providerTimestamp = (date: Date) => new Date(date.getTime() - 3 * 60 * 60_000).toISOString().replace("Z", "-03:00");
function providerDate(value: string | null | undefined) {
  if (!value) return undefined;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) throw providerError();
  return date;
}

const preferenceSchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  init_point: z.string().url(),
  sandbox_init_point: z.string().url().optional(),
  expiration_date_to: z.string().optional(),
});

// O Mercado Pago devolve `null` (não ausência) em campos sem valor: `date_of_expiration`
// é null em saldo em conta e cartão. Recusar null deixava pagamentos aprovados sem confirmação.
const paymentSchema = z.object({
  id: z.union([z.string(), z.number()]).transform(String),
  external_reference: z.string().min(1),
  // Vendedor que recebeu o pagamento: conferido contra a conta da organização do pedido.
  collector_id: z.union([z.string(), z.number()]).transform(String).nullish(),
  status: z.string().min(1),
  status_detail: z.string().nullish(),
  currency_id: z.literal("BRL"),
  transaction_amount: z.number().nonnegative(),
  transaction_amount_refunded: z.number().nonnegative().nullish(),
  date_of_expiration: z.string().nullish(),
  // Repasse ao vendedor (split): quando o dinheiro é liberado na conta dele e quanto chegou.
  money_release_date: z.string().nullish(),
  money_release_status: z.string().nullish(),
  transaction_details: z.object({ net_received_amount: z.number().nullish() }).nullish(),
  fee_details: z.array(z.object({ amount: z.number().nonnegative(), type: z.string().nullish(), fee_payer: z.string().nullish() })).nullish(),
  // Movimentações de taxa; `amounts.refunded` mostra quanto o provedor devolveu num estorno.
  charges_details: z.array(z.object({
    type: z.string().nullish(),
    accounts: z.object({ from: z.string().nullish(), to: z.string().nullish() }).nullish(),
    amounts: z.object({ original: z.number().nonnegative().nullish(), refunded: z.number().nonnegative().nullish() }).nullish(),
  })).nullish(),
  point_of_interaction: z.object({
    transaction_data: z.object({
      qr_code: z.string().nullish(),
      qr_code_base64: z.string().nullish(),
      date_of_expiration: z.string().nullish(),
    }).nullish(),
  }).nullish(),
});
const merchantOrderSearchSchema = z.object({
  elements: z.array(z.object({
    external_reference: z.string().nullish(),
    payments: z.array(z.object({
      id: z.union([z.string(), z.number()]).transform(String),
      status: z.string().nullish(),
    })).nullish(),
  })).nullish(),
});
const webhookPayloadSchema = z.object({
  id: z.union([z.string(), z.number()]).optional(),
  type: z.string().optional(),
  action: z.string().optional(),
  user_id: z.union([z.string(), z.number()]).optional(),
  data: z.object({ id: z.union([z.string(), z.number()]).optional() }).optional(),
});

async function requestJson(
  path: string,
  accessToken: string,
  init: RequestInit = {},
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(new URL(path, API), {
      ...init,
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${accessToken}`,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
      signal: AbortSignal.timeout(15000),
      cache: "no-store",
      redirect: "error",
    });
  } catch (error) {
    providerDiagnostic("request_failed", {
      path,
      errorName: error instanceof Error ? error.name : "unknown",
    });
    throw providerError();
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const parsedError = z.object({
      error: z.string().optional(),
      cause: z.array(z.object({ code: z.union([z.string(), z.number()]).optional() })).optional(),
    }).safeParse(body);
    const causeCodes = parsedError.success
      ? (parsedError.data.cause ?? []).map((cause) => safeDiagnosticCode(cause.code) ?? "unknown")
      : [];
    providerDiagnostic("request_rejected", {
      path,
      status: response.status,
      requestId: response.headers.get("x-request-id") ?? undefined,
      errorCode: parsedError.success
        ? safeDiagnosticCode(parsedError.data.error)
        : undefined,
      causeCodes: causeCodes.length ? causeCodes.join(",") : undefined,
    });
    // 400/422: o provedor validou e recusou, nada foi criado. Outros (401, 409, 5xx…) ficam incertos.
    if (response.status === 400 || response.status === 422) {
      throw new ProviderRejectedError(response.status, causeCodes, providerError().message);
    }
    throw providerError();
  }
  return body;
}

function mapStatus(status: string, detail: string | null | undefined): ProviderPaymentStatus {
  switch (status) {
    case "approved":
      return "PAID";
    case "pending":
    case "in_process":
    case "authorized":
      return "PENDING";
    case "in_mediation":
      return "DISPUTED";
    case "rejected":
      return "FAILED";
    case "cancelled":
      return detail === "expired" ? "EXPIRED" : "CANCELLED";
    case "refunded":
      return "REFUNDED";
    case "charged_back":
      return "CHARGED_BACK";
    default:
      throw providerError();
  }
}

/**
 * Tarifa de processamento que ficou com o Mercado Pago: cobrada menos devolvida em estornos.
 * Fonte preferida: `charges_details` com destino "mp". Ali aparecem todas as tarifas do
 * provedor, inclusive a de antecipação do cartão (`financed_advance_fee`), que NÃO vem em
 * `fee_details`; contar só `fee_details` subestimava a tarifa e, depois do estorno, subtraía
 * devoluções de tarifas nunca contadas. Sem `amounts.original` em todas elas, cai em
 * `fee_details` (sem `application_fee`, que é a comissão da plataforma, já lançada na
 * venda). Null quando o provedor não informa a tarifa.
 * Cobranças pagas pelo comprador (juros do parcelamento: `from`/`fee_payer` "payer") não
 * saem do valor do vendedor e ficam de fora.
 */
function netProcessingFeeCents(payment: z.infer<typeof paymentSchema>) {
  const mpCharges = (payment.charges_details ?? []).filter((charge) => charge.type === "fee" && charge.accounts?.to === "mp" && charge.accounts?.from !== "payer");
  const refunded = mpCharges.reduce((total, charge) => total + cents(charge.amounts?.refunded ?? 0), 0);
  if (mpCharges.length && mpCharges.every((charge) => typeof charge.amounts?.original === "number")) {
    const charged = mpCharges.reduce((total, charge) => total + cents(charge.amounts!.original!), 0);
    return Math.max(0, charged - refunded);
  }
  if (!payment.fee_details) return null;
  const charged = payment.fee_details.filter((fee) => fee.type !== "application_fee" && fee.fee_payer !== "payer").reduce((total, fee) => total + cents(fee.amount), 0);
  return Math.max(0, charged - refunded);
}

function toSnapshot(raw: unknown): ProviderPaymentSnapshot {
  const parsed = paymentSchema.safeParse(raw);
  if (!parsed.success) throw providerError();
  const payment = parsed.data;
  const expiration = payment.point_of_interaction?.transaction_data?.date_of_expiration ?? payment.date_of_expiration;
  return {
    providerPaymentId: payment.id,
    externalReference: payment.external_reference,
    status: mapStatus(payment.status, payment.status_detail),
    rawStatus: payment.status_detail
      ? `${payment.status}:${payment.status_detail}`
      : payment.status,
    amountCents: cents(payment.transaction_amount),
    processingFeeCents: netProcessingFeeCents(payment),
    refundedCents: payment.transaction_amount_refunded == null ? null : cents(payment.transaction_amount_refunded),
    release: {
      at: providerDate(payment.money_release_date) ?? null,
      status: payment.money_release_status?.slice(0, 32) ?? null,
      netCents: payment.transaction_details?.net_received_amount == null ? null : cents(payment.transaction_details.net_received_amount),
    },
    pixCopyPaste: payment.point_of_interaction?.transaction_data?.qr_code ?? undefined,
    pixQrCodeBase64: payment.point_of_interaction?.transaction_data?.qr_code_base64 ?? undefined,
    expiresAt: providerDate(expiration),
    collectorAccountId: payment.collector_id ?? null,
  };
}

const SNAPSHOT_PRIORITY: Record<ProviderPaymentStatus, number> = {
  PAID: 0,
  REFUNDED: 1,
  CHARGED_BACK: 2,
  DISPUTED: 3,
  PENDING: 4,
  FAILED: 5,
  CANCELLED: 6,
  EXPIRED: 7,
};

/**
 * Janela aceita para o `ts` assinado do webhook: limita o reenvio de um aviso capturado.
 * O passado é largo (1 h) para não recusar reentregas atrasadas do próprio Mercado Pago;
 * mesmo recusado, o pagamento ainda é confirmado pela reconciliação.
 */
export const WEBHOOK_TS_TOLERANCE_MS = { past: 60 * 60_000, future: 5 * 60_000 } as const;

/** `ts` do x-signature em milissegundos (o Mercado Pago manda ms; aceita também segundos). */
function webhookTimestampMs(ts: string): number | null {
  if (!/^\d{9,13}$/.test(ts)) return null;
  return ts.length >= 13 ? Number(ts) : Number(ts) * 1000;
}

export class MercadoPagoAdapter implements PaymentProviderAdapter {
  readonly id = "mercadopago";
  readonly isSimulated = false;
  readonly minPixValidityMs = PIX_VALIDITY_MINUTES * 60_000 + PIX_VALIDITY_MARGIN_MS;
  readonly supportedMethods: readonly ("PIX" | "CREDIT_CARD")[];

  constructor(
    private readonly db: Db,
    private readonly webhookSecret: string | undefined,
  ) {
    const e = env();
    const key = e.MERCADO_PAGO_TOKEN_ENCRYPTION_KEY;
    const validKey = !!key && Buffer.from(key, "base64").length === 32;
    this.supportedMethods =
      e.MERCADO_PAGO_CLIENT_ID &&
      e.MERCADO_PAGO_CLIENT_SECRET &&
      validKey &&
      webhookSecret
        ? ["PIX", "CREDIT_CARD"]
        : [];
  }

  async createPayment(input: CreatePaymentInput): Promise<CreatedPayment> {
    if (
      !this.supportedMethods.includes(input.method) ||
      !input.marketplace.organizationId ||
      input.amountCents <= 0 ||
      input.expiresAt <= new Date()
    ) {
      throw providerError();
    }

    // Verificações prévias: nada aqui pode criar cobrança, então uma recusa é definitiva.
    let accessToken: string;
    try {
      accessToken = await getMercadoPagoAccessToken(this.db, input.marketplace.organizationId, { newCharge: true });
    } catch {
      providerDiagnostic("seller_account_unavailable", {});
      throw new PaymentNotStartedError(
        "ACCOUNT_NOT_CONNECTED",
        "O organizador deste evento ainda não está com a conta de recebimento ativa. Tente novamente mais tarde ou fale com o organizador.",
      );
    }
    let rawMethods: unknown;
    try {
      rawMethods = await requestJson("/v1/payment_methods", accessToken);
    } catch {
      throw new PaymentNotStartedError("PRECHECK_FAILED", "Não foi possível iniciar o pagamento agora. Tente novamente em instantes.");
    }
    const methods = methodsSchema.safeParse(rawMethods);
    if (!methods.success) {
      providerDiagnostic("invalid_payment_methods_response", {});
      throw new PaymentNotStartedError("PRECHECK_FAILED", "Não foi possível iniciar o pagamento agora. Tente novamente em instantes.");
    }
    const card = input.method === "CREDIT_CARD";
    const allowed = allowedCheckoutMethods(methods.data, input.method);
    if (allowed.length === 0) {
      providerDiagnostic(card ? "card_method_unavailable" : "pix_method_unavailable", { methods: methods.data.length });
      throw card
        ? new PaymentNotStartedError("CARD_UNAVAILABLE", "O organizador deste evento ainda não pode receber por cartão. Tente pagar com PIX ou fale com o organizador.")
        : new PaymentNotStartedError("PIX_UNAVAILABLE", "O organizador deste evento ainda não pode receber por PIX. Tente novamente mais tarde ou fale com o organizador.");
    }

    if (!card) return this.createPix(input, accessToken);

    const appUrl = new URL(env().APP_URL);
    const returnUrl = new URL(`/pedido/${encodeURIComponent(input.orderId)}`, appUrl).href;
    const now = new Date();
    const body = {
      items: [{
        id: input.paymentId,
        title: input.description.slice(0, 256),
        quantity: 1,
        currency_id: "BRL",
        unit_price: amount(input.amountCents),
      }],
      payer: { email: input.payer.email },
      external_reference: input.paymentId,
      marketplace_fee: amount(input.marketplace.applicationFeeCents),
      payment_methods: {
        ...checkoutExclusions(methods.data, allowed),
        // Máximo de parcelas do crédito (débito/pré-pago não parcelam). Os juros, quando há,
        // o Mercado Pago mostra e cobra do comprador; o valor do pedido continua sendo o
        // `transaction_amount` conferido na confirmação (divergência não emite ingresso).
        installments: checkoutMaxInstallments(),
      },
      notification_url: new URL("/api/webhooks/mercadopago", appUrl).href,
      back_urls: {
        success: returnUrl,
        pending: returnUrl,
        failure: returnUrl,
      },
      auto_return: "approved",
      expires: true,
      expiration_date_from: now.toISOString(),
      expiration_date_to: input.expiresAt.toISOString(),
    };
    const raw = await requestJson("/checkout/preferences", accessToken, {
      method: "POST",
      headers: { "X-Idempotency-Key": input.idempotencyKey },
      body: JSON.stringify(body),
    });
    const parsed = preferenceSchema.safeParse(raw);
    if (!parsed.success) {
      providerDiagnostic("invalid_preference_response", {
        fields: parsed.error.issues.map((issue) => issue.path.join(".")).join(","),
      });
      throw providerError();
    }
    for (const checkoutUrl of [parsed.data.init_point, parsed.data.sandbox_init_point].filter(Boolean)) {
      const host = new URL(checkoutUrl!).hostname;
      if (!["www.mercadopago.com.br", "mercadopago.com.br", "sandbox.mercadopago.com.br"].includes(host)) {
        throw providerError();
      }
    }
    // O link segue a credencial do vendedor, não o ambiente da aplicação. Com token TEST-
    // o checkout de sandbox só aceitou saldo em conta (cartão caía em /congrats/recover/error/);
    // um vendedor de teste com credencial APP_USR- paga com cartão de teste pelo init_point.
    const checkoutUrl = accessToken.startsWith("TEST-")
      ? parsed.data.sandbox_init_point ?? parsed.data.init_point
      : parsed.data.init_point;
    return {
      providerPaymentId: null,
      providerPreferenceId: parsed.data.id,
      status: "PENDING" as const,
      rawStatus: "preference_created",
      checkoutUrl,
      expiresAt: providerDate(parsed.data.expiration_date_to) ?? input.expiresAt,
    };
  }

  /**
   * PIX no próprio site: cria o pagamento em `/v1/payments` com o token do vendedor e
   * devolve o QR code e o copia e cola. A confirmação é a mesma do Checkout Pro (webhook e
   * consulta autenticada pela nossa referência). `application_fee` é a comissão do split
   * (na preferência, o campo equivalente é `marketplace_fee`).
   */
  private async createPix(input: CreatePaymentInput, accessToken: string): Promise<CreatedPayment> {
    const [firstName, ...rest] = input.payer.name.trim().split(/\s+/);
    const body = {
      transaction_amount: amount(input.amountCents),
      description: input.description.slice(0, 256),
      payment_method_id: "pix",
      external_reference: input.paymentId,
      notification_url: new URL("/api/webhooks/mercadopago", env().APP_URL).href,
      date_of_expiration: providerTimestamp(input.expiresAt),
      ...(input.marketplace.applicationFeeCents > 0 ? { application_fee: amount(input.marketplace.applicationFeeCents) } : {}),
      payer: {
        email: input.payer.email,
        ...(firstName ? { first_name: firstName } : {}),
        ...(rest.length ? { last_name: rest.join(" ") } : {}),
      },
    };
    let raw: unknown;
    try {
      raw = await requestJson("/v1/payments", accessToken, {
        method: "POST",
        headers: { "X-Idempotency-Key": input.idempotencyKey },
        body: JSON.stringify(body),
      });
    } catch (error) {
      // 400/422: o provedor recusou e nada foi criado; o comprador pode tentar de novo.
      if (error instanceof ProviderRejectedError) {
        throw new PaymentNotStartedError("PIX_REJECTED", "O Mercado Pago não aceitou gerar este PIX. Tente novamente ou pague com cartão.");
      }
      throw error;
    }
    const snapshot = toSnapshot(raw);
    // Resposta de outra cobrança nunca pode virar o QR deste pedido: fica incerta.
    if (snapshot.externalReference !== input.paymentId || snapshot.amountCents !== input.amountCents) {
      throw lookupFailure("pix_response_mismatch", { paymentId: input.paymentId });
    }
    return {
      providerPaymentId: snapshot.providerPaymentId,
      status: snapshot.status,
      rawStatus: snapshot.rawStatus,
      pixCopyPaste: snapshot.pixCopyPaste,
      pixQrCodeBase64: snapshot.pixQrCodeBase64,
      expiresAt: snapshot.expiresAt ?? input.expiresAt,
    };
  }

  async getPayment(
    providerPaymentId: string,
    context: { organizationId?: string; providerAccountId?: string } = {},
  ) {
    const accessToken = context.providerAccountId
      ? await getMercadoPagoAccessTokenForUser(this.db, context.providerAccountId)
      : context.organizationId
        ? await getMercadoPagoAccessToken(this.db, context.organizationId)
        : await this.accessTokenForPayment(providerPaymentId);
    const raw = await requestJson(
      `/v1/payments/${encodeURIComponent(providerPaymentId)}`,
      accessToken,
    );
    return toSnapshot(raw);
  }

  /**
   * Pagamento do Checkout Pro de uma tentativa nossa; null = nenhum pagamento no checkout
   * até agora (não prova ausência). A busca de pagamentos (`/v1/payments/search`) pode não
   * listar pagamentos recentes ou de usuários de teste; a merchant order da preferência
   * lista todos os pagamentos daquele checkout. Cada candidato é relido em
   * `/v1/payments/{id}` e precisa ter a nossa referência externa.
   */
  async findCheckoutPayment(idempotencyKey: string) {
    const { payment, accessToken } = await this.checkoutContext(idempotencyKey);
    if (!payment.providerPreferenceId) throw lookupFailure("payment_without_preference", { paymentId: payment.id });
    const merchantOrders = merchantOrderSearchSchema.safeParse(await requestJson(
      `/merchant_orders/search?preference_id=${encodeURIComponent(payment.providerPreferenceId)}`,
      accessToken,
    ));
    if (!merchantOrders.success) throw lookupFailure("merchant_orders_unexpected_shape", { paymentId: payment.id });
    const ids = new Set<string>();
    for (const order of merchantOrders.data.elements ?? []) {
      if (order.external_reference && order.external_reference !== payment.id) continue;
      for (const candidate of order.payments ?? []) ids.add(candidate.id);
    }
    if (ids.size === 0) for (const id of await this.searchByReference(payment.id, accessToken)) ids.add(id);
    return this.bestSnapshot(payment.id, ids, accessToken);
  }

  private async searchByReference(paymentId: string, accessToken: string) {
    const search = z.object({
      results: z.array(z.object({ id: z.union([z.string(), z.number()]).transform(String) }).passthrough()),
    }).safeParse(await requestJson(
      `/v1/payments/search?external_reference=${encodeURIComponent(paymentId)}&limit=10`,
      accessToken,
    ));
    if (!search.success) throw lookupFailure("payments_search_unexpected_shape", { paymentId });
    return search.data.results.map((result) => result.id);
  }

  private async bestSnapshot(paymentId: string, ids: Set<string>, accessToken: string) {
    if (ids.size > 10) throw lookupFailure("too_many_candidates", { paymentId, candidates: ids.size });
    if (ids.size === 0) return null;
    const snapshots: ProviderPaymentSnapshot[] = [];
    for (const id of ids) {
      const snapshot = toSnapshot(await requestJson(`/v1/payments/${encodeURIComponent(id)}`, accessToken));
      if (snapshot.externalReference === paymentId) snapshots.push(snapshot);
    }
    if (snapshots.length === 0) throw lookupFailure("no_candidate_with_reference", { paymentId, candidates: ids.size });
    // Um checkout pode ter várias tentativas (cartão recusado, depois saldo aprovado):
    // a tentativa que movimentou dinheiro prevalece sobre as recusadas.
    return snapshots.sort((a, b) => SNAPSHOT_PRIORITY[a.status] - SNAPSHOT_PRIORITY[b.status])[0];
  }

  async findPaymentByReference(idempotencyKey: string) {
    const context = await this.checkoutContext(idempotencyKey);
    if (!context.payment.providerPreferenceId) {
      // PIX gerado no site: não há preferência, só a nossa referência no pagamento.
      if (context.payment.method !== "PIX") throw lookupFailure("payment_without_preference", { paymentId: context.payment.id });
      const ids = new Set(await this.searchByReference(context.payment.id, context.accessToken));
      const pix = await this.bestSnapshot(context.payment.id, ids, context.accessToken);
      if (pix) return pix;
      // A busca pode atrasar: ausência só é definitiva um dia depois de o código vencer.
      const definitiveAt = new Date(context.payment.createdAt.getTime() + this.minPixValidityMs + 24 * 60 * 60_000);
      if (Date.now() <= definitiveAt.getTime()) throw new PaymentNotYetFoundError(definitiveAt);
      return null;
    }
    const found = await this.findCheckoutPayment(idempotencyKey);
    if (found) return found;
    // Ausência só é definitiva depois que a preferência venceu há mais de um dia.
    const { payment, accessToken } = context;
    const preference = z.object({
      external_reference: z.string(),
      expiration_date_to: z.string().nullish(),
    }).safeParse(await requestJson(
      `/checkout/preferences/${encodeURIComponent(context.payment.providerPreferenceId)}`,
      accessToken,
    ));
    if (!preference.success) throw lookupFailure("preference_unexpected_shape", { paymentId: payment.id });
    if (preference.data.external_reference !== payment.id) throw lookupFailure("preference_reference_mismatch", { paymentId: payment.id });
    const expiresAt = providerDate(preference.data.expiration_date_to);
    // Sem data de vencimento não há quando concluir: segue como falha a investigar.
    if (!expiresAt) throw lookupFailure("preference_without_expiration", { paymentId: payment.id });
    const definitiveAt = new Date(expiresAt.getTime() + 24 * 60 * 60 * 1000);
    // Checkout abandonado ainda na janela: esperado, não é falha do provedor.
    if (Date.now() <= definitiveAt.getTime()) throw new PaymentNotYetFoundError(definitiveAt);
    return null;
  }

  private async checkoutContext(idempotencyKey: string) {
    const payment = await this.db.payment.findUnique({
      where: { idempotencyKey },
      select: {
        id: true,
        method: true,
        createdAt: true,
        providerPreferenceId: true,
        order: { select: { organizationId: true } },
      },
    });
    if (!payment) throw lookupFailure("payment_not_found");
    const accessToken = await getMercadoPagoAccessToken(this.db, payment.order.organizationId);
    return { payment, accessToken };
  }

  async refundPayment(input: {
    providerPaymentId: string;
    amountCents: number;
    idempotencyKey: string;
    organizationId?: string;
  }): Promise<RefundResult> {
    if (!input.organizationId || input.amountCents <= 0) throw providerError();
    const accessToken = await getMercadoPagoAccessToken(this.db, input.organizationId);
    const raw = await requestJson(
      `/v1/payments/${encodeURIComponent(input.providerPaymentId)}/refunds`,
      accessToken,
      {
        method: "POST",
        headers: { "X-Idempotency-Key": input.idempotencyKey },
        body: JSON.stringify({ amount: amount(input.amountCents) }),
      },
    );
    const result = z.object({
      id: z.union([z.string(), z.number()]).transform(String),
      status: z.enum(["approved", "pending", "rejected"]),
    }).safeParse(raw);
    if (!result.success) throw providerError();
    return {
      providerRefundId: result.data.id,
      status:
        result.data.status === "approved"
          ? "SUCCEEDED"
          : result.data.status === "pending"
            ? "PENDING"
            : "FAILED",
    };
  }

  async verifyWebhook(req: WebhookRequest): Promise<WebhookVerification> {
    if (!this.webhookSecret) {
      return { valid: false, reason: "MERCADO_PAGO_WEBHOOK_SECRET não configurado" };
    }
    const signature = req.headers.get("x-signature");
    const requestId = req.headers.get("x-request-id");
    const dataId = req.url.searchParams.get("data.id");
    // IPN no formato antigo (?id=…&topic=payment|merchant_order) chega sem assinatura,
    // junto com o webhook assinado do mesmo evento. Nada é processado a partir dele;
    // responder 200 só evita que o Mercado Pago o reenvie sem fim.
    if (!signature && !dataId && req.url.searchParams.has("topic") && req.url.searchParams.has("id")) {
      return { valid: false, ignore: true, reason: "IPN sem assinatura (formato antigo)" };
    }
    if (!signature || !requestId || !dataId) {
      return { valid: false, reason: `assinatura ou identificadores ausentes ${webhookShape(req.url, signature, requestId)}` };
    }
    const parts = new Map<string, string>();
    for (const component of signature.split(",")) {
      const separator = component.indexOf("=");
      if (separator <= 0) continue;
      const key = component.slice(0, separator).trim();
      const value = component.slice(separator + 1).trim();
      if (parts.has(key)) return { valid: false, reason: "assinatura malformada" };
      parts.set(key, value);
    }
    const timestamp = parts.get("ts");
    const signatureValue = parts.get("v1");
    if (!timestamp || !signatureValue) {
      return { valid: false, reason: "assinatura malformada" };
    }
    const manifest = `id:${dataId.toLowerCase()};request-id:${requestId};ts:${timestamp};`;
    const expected = createHmac("sha256", this.webhookSecret).update(manifest).digest("hex");
    if (!safeEqual(signatureValue, expected)) {
      return { valid: false, reason: "assinatura inválida" };
    }
    const signedAt = webhookTimestampMs(timestamp);
    const age = signedAt === null ? NaN : Date.now() - signedAt;
    if (!(age <= WEBHOOK_TS_TOLERANCE_MS.past && age >= -WEBHOOK_TS_TOLERANCE_MS.future)) {
      return { valid: false, reason: "timestamp fora da tolerância" };
    }

    let rawPayload: unknown;
    try {
      rawPayload = JSON.parse(req.rawBody);
    } catch {
      return { valid: false, reason: "corpo inválido" };
    }
    const parsedPayload = webhookPayloadSchema.safeParse(rawPayload);
    if (!parsedPayload.success) return { valid: false, reason: "corpo inválido" };
    const payload = parsedPayload.data;
    if (payload.user_id === undefined) {
      return { valid: false, reason: "conta do vendedor ausente" };
    }
    if (payload.data?.id && String(payload.data.id).toLowerCase() !== dataId.toLowerCase()) {
      return { valid: false, reason: "id do evento divergente" };
    }
    const eventType = payload.action ?? payload.type ?? "unknown";
    // `merchant_order` e outros tópicos trazem em data.id um id que não é de pagamento:
    // consultá-lo em /v1/payments falharia e o provedor reenviaria o aviso sem fim.
    const isPayment = payload.type === "payment" || eventType.startsWith("payment.");
    return {
      valid: true,
      // A assinatura cobre data.id, x-request-id e ts, não o corpo: a chave de duplicidade
      // começa pelo data.id assinado, então um corpo alterado num reenvio só consegue
      // reconsultar o mesmo pagamento (processamento idempotente), nunca outro.
      externalEventId: `${dataId.toLowerCase()}:${payload.id ?? timestamp}`,
      eventType,
      providerPaymentId: isPayment ? dataId : null,
      providerAccountId: String(payload.user_id),
      payload,
    };
  }

  /**
   * Conta nunca conectada (nem revogada) e pagamento desconhecido: nenhum pedido nosso
   * depende desse aviso. Vendedor desconectado ou pagamento nosso continuam no alerta.
   */
  async isForeignWebhook({ providerPaymentId, payload }: { providerPaymentId: string; payload: unknown }) {
    const userId = (payload as { user_id?: unknown } | null)?.user_id;
    if (typeof userId !== "string" && typeof userId !== "number") return false;
    const [account, payment] = await Promise.all([
      this.db.mercadoPagoAccount.findFirst({ where: { mercadoPagoUserId: String(userId) }, select: { id: true } }),
      this.db.payment.findFirst({ where: { provider: this.id, providerPaymentId }, select: { id: true } }),
    ]);
    return !account && !payment;
  }

  /**
   * Toda cobrança da organização é criada com o token da conta conectada dela, então o
   * `collector_id` legítimo é sempre essa conta. Revogada continua valendo: avisos
   * tardios e estornos de vendas antigas ainda chegam por ela.
   */
  async receivingAccountId(organizationId: string) {
    const account = await this.db.mercadoPagoAccount.findUnique({ where: { organizationId }, select: { mercadoPagoUserId: true } });
    return account?.mercadoPagoUserId ?? null;
  }

  private async accessTokenForPayment(providerPaymentId: string) {
    const payment = await this.db.payment.findFirst({
      where: { provider: this.id, providerPaymentId },
      select: { order: { select: { organizationId: true } } },
    });
    if (!payment) throw providerError();
    return getMercadoPagoAccessToken(this.db, payment.order.organizationId);
  }
}
