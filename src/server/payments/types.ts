import type { Prisma } from "@/generated/prisma/client";
// Contrato neutro de provedor de pagamentos. Nenhum status vindo do cliente
// ou do corpo do webhook é confiável: o sistema sempre consulta `getPayment`.
import { AppError } from "../errors";

export type PaymentNotStartedReason = "PIX_UNAVAILABLE" | "PIX_REJECTED" | "CARD_UNAVAILABLE" | "ACCOUNT_NOT_CONNECTED" | "PRECHECK_FAILED";

/**
 * Recusa ANTES de qualquer pedido de cobrança ao provedor (verificações prévias), ou PIX
 * recusado por ele de forma definitiva (400/422, `PIX_REJECTED`).
 * Como nenhuma cobrança pode ter sido criada, a tentativa pode ser encerrada como
 * FAILED e outra tentativa é permitida — ao contrário de falhas durante a criação,
 * que continuam incertas até a reconciliação.
 */
export class PaymentNotStartedError extends AppError {
  constructor(
    public readonly reason: PaymentNotStartedReason,
    message: string,
  ) {
    super("PROVIDER_ERROR", message);
    this.name = "PaymentNotStartedError";
  }
}

/**
 * O provedor recebeu o pedido e o recusou de forma definitiva (HTTP 400/422): nada foi
 * criado nele. Diferente de timeout, 5xx ou 409, em que o resultado é incerto.
 * `causeCodes` são só os códigos (ex.: "2031"); a mensagem do provedor nunca é guardada.
 */
export class ProviderRejectedError extends AppError {
  constructor(
    public readonly httpStatus: number,
    public readonly causeCodes: readonly string[],
    message: string,
  ) {
    super("PROVIDER_ERROR", message);
    this.name = "ProviderRejectedError";
  }
}

/**
 * Busca por referência sem pagamento encontrado, mas ainda sem poder afirmar a
 * ausência (ex.: preferência do checkout aberta ou vencida há menos de um dia).
 * Inconclusivo como qualquer PROVIDER_ERROR, porém esperado em todo checkout
 * abandonado: a reconciliação tenta de novo mais tarde sem registrar como falha.
 */
export class PaymentNotYetFoundError extends AppError {
  constructor(public readonly retryAfter: Date | null) {
    super("PROVIDER_ERROR", "Não foi possível concluir a operação com o Mercado Pago.");
    this.name = "PaymentNotYetFoundError";
  }
}

export type ProviderMethod = "PIX" | "CREDIT_CARD";

/**
 * Validade do código PIX mostrado no site. 30 min é o mínimo que o Mercado Pago aceita em
 * `date_of_expiration`; ao gerar o código, a reserva é estendida para durar o mesmo tempo.
 */
export const PIX_VALIDITY_MINUTES = 30;

export type ProviderPaymentStatus = "PENDING" | "PAID" | "FAILED" | "EXPIRED" | "CANCELLED" | "REFUNDED" | "DISPUTED" | "CHARGED_BACK";

export interface CreatePaymentInput {
  /** Nosso Payment.id — enviado como referência externa. */
  paymentId: string;
  orderId: string;
  amountCents: number;
  method: ProviderMethod;
  description: string;
  payer: { email: string; name: string };
  /** Prazo do provedor alinhado ao fim da reserva de estoque. */
  expiresAt: Date;
  idempotencyKey: string;
  marketplace: {
    organizationId: string;
    /** Conta do organizador no provedor (OAuth). Nulo no simulado. */
    sellerAccountId: string | null;
    /** Comissão a reter via split nativo, quando suportado pelo método. */
    applicationFeeCents: number;
  };
  /** Somente simulado: resultado desejado para cartão. */
  simulatedCardOutcome?: "approve" | "decline";
}

export interface CreatedPayment {
  /** Checkout Pro creates a preference before the buyer creates a payment. */
  providerPaymentId: string | null;
  providerPreferenceId?: string;
  status: ProviderPaymentStatus;
  rawStatus: string;
  pixCopyPaste?: string;
  pixQrCodeBase64?: string;
  checkoutUrl?: string;
  expiresAt?: Date;
}

export interface ProviderPaymentSnapshot {
  providerPaymentId: string;
  externalReference: string;
  status: ProviderPaymentStatus;
  rawStatus: string;
  amountCents: number;
  processingFeeCents: number | null;
  /** Total já estornado no provedor (estornos parciais somados); null se o provedor não informa. */
  refundedCents?: number | null;
  /** Repasse ao vendedor: liberação do dinheiro na conta dele e o líquido recebido (quando o provedor informa). */
  release?: { at: Date | null; status: string | null; netCents: number | null };
  /** Instruções da cobrança existente, inclusive na recuperação por referência. */
  pixCopyPaste?: string;
  pixQrCodeBase64?: string;
  expiresAt?: Date;
  /**
   * Conta que recebeu o dinheiro (no Mercado Pago, `collector_id`). Ausente quando o
   * provedor não tem esse conceito (simulado); null quando deveria vir e não veio.
   */
  collectorAccountId?: string | null;
}

export interface RefundResult {
  providerRefundId: string;
  status: "SUCCEEDED" | "PENDING" | "FAILED";
}

export interface WebhookRequest {
  headers: Headers;
  rawBody: string;
  url: URL;
}

export type WebhookVerification =
  // ignore: aviso conhecido que não deve ser processado nem reenviado (responde 200).
  | { valid: false; reason: string; ignore?: boolean }
  | {
      valid: true;
      externalEventId: string;
      eventType: string;
      providerPaymentId: string | null;
      providerAccountId?: string;
      payload: unknown;
    };

export interface PaymentProviderAdapter {
  readonly id: string;
  readonly isSimulated: boolean;
  readonly supportedMethods: readonly ProviderMethod[];
  /**
   * Opcional: validade mínima (ms) que o provedor aceita para um código PIX novo. A reserva
   * do pedido é estendida até lá, para o código não valer mais do que os ingressos.
   */
  readonly minPixValidityMs?: number;
  createPayment(input: CreatePaymentInput): Promise<CreatedPayment>;
  getPayment(providerPaymentId: string, context?: { organizationId?: string; providerAccountId?: string }): Promise<ProviderPaymentSnapshot>;
  refundPayment(input: { providerPaymentId: string; amountCents: number; idempotencyKey: string; organizationId?: string }): Promise<RefundResult>;
  verifyWebhook(req: WebhookRequest): Promise<WebhookVerification>;
  /**
   * Opcional: o aviso é de uma conta que nunca foi conectada ao app e de um pagamento
   * que não existe aqui (ex.: validação de cartão de R$ 0 em outra conta)? Só é
   * consultado depois que o processamento falhou; true = marcar como ignorado.
   */
  isForeignWebhook?(event: { providerPaymentId: string; payload: unknown }): Promise<boolean>;
  /**
   * Opcional: conta do provedor que recebe as vendas da organização (a que cria as
   * cobranças dela). Com este método, um pagamento só vale para um pedido se o
   * `collectorAccountId` do snapshot for esta conta; null = organização sem conta.
   */
  receivingAccountId?(organizationId: string): Promise<string | null>;
  /**
   * Opcional: localiza no provedor um pagamento pela nossa chave de idempotência
   * (referência externa). Usado na reconciliação quando o processo caiu entre a
   * criação no provedor e o registro do id localmente.
   * null significa ausência confirmada, segura para permitir outra cobrança.
   * Resultado inconclusivo/consistência eventual deve lançar erro.
   */
  findPaymentByReference?(idempotencyKey: string): Promise<ProviderPaymentSnapshot | null>;
  /**
   * Opcional: pagamento já feito no checkout hospedado desta tentativa (ex.: Checkout Pro),
   * para recuperar a confirmação sem depender do webhook. null = nada pago até agora,
   * o que NÃO prova ausência; resultado inconclusivo lança erro.
   */
  findCheckoutPayment?(idempotencyKey: string): Promise<ProviderPaymentSnapshot | null>;
}

/**
 * Pagamento aprovado a mais para um pedido já pago (outra tentativa ou o mesmo checkout):
 * fica PAID com esta marca, fora do razão, para reembolso manual pelo admin.
 */
export const DUPLICATE_PAYMENT_FLAG = "DUPLICATE_PAYMENT_REQUIRES_REFUND";

/** Pagamentos que pagaram o pedido (o reembolso usa o primeiro): sem os duplicados marcados. */
/**
 * Pagamento pago em que o provedor mostra mais estornado do que os reembolsos do site (estorno
 * parcial feito direto no painel do provedor): ingressos e razão não acompanharam. Segue pago e
 * válido; vai para a revisão manual do admin e some sozinho quando os reembolsos alcançam o valor.
 */
export const UNTRACKED_PROVIDER_REFUND_FLAG = "PROVIDER_REFUND_UNTRACKED";

export const VALID_PAID_PAYMENTS = {
  where: { status: "PAID", OR: [{ failureReason: null }, { failureReason: { not: DUPLICATE_PAYMENT_FLAG } }] },
  orderBy: { paidAt: "asc" },
} satisfies Prisma.Order$paymentsArgs;
