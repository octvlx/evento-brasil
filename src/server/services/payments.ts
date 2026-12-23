// Pagamentos: início do checkout, processamento de webhooks e aplicação do
// status autoritativo do provedor. Um redirect de checkout NUNCA confirma
// pagamento; só `getPayment` no provedor, após webhook verificado ou consulta.
import "server-only";
import type { Payment, Prisma } from "@/generated/prisma/client";
import { hasEventEnded } from "@/lib/event-lifecycle";
import { TX_OPTIONS, type Db } from "../db";
import { audit } from "../audit";
import { assertActive, type Actor } from "../auth/permissions";
import { env } from "../env";
import { AppError, forbidden, invalidState, notFound } from "../errors";
import { DUPLICATE_PAYMENT_FLAG, PaymentNotStartedError, UNTRACKED_PROVIDER_REFUND_FLAG, type PaymentProviderAdapter, type ProviderPaymentSnapshot, type WebhookRequest } from "../payments/types";
import { assertCheckoutReviewed } from "./checkout-review";
import { financeLog } from "./finance-log";
import { postProcessingFee, postReversal, postSale, reserveFeeRecoveryCents } from "./ledger";
import { acquireLateInventoryTx, finalizePaidOrderTx, lockEvent, lockEventShared, lockOrder, releaseOrderTx } from "./orders";

/** A confirmação sob trava compartilhada encontrou o caso tardio: refaz com a exclusiva. */
class NeedsExclusiveEventLock extends Error {}
import { notifyOrderPaid } from "./notifications";
import { closePendingTransfersTx, confirmRefundTx, OPEN_REFUND_STATUSES, partialRefundCents, processRefund } from "./refunds";

export async function startPayment(
  db: Db,
  adapter: PaymentProviderAdapter,
  actor: Actor,
  orderId: string,
  method: "PIX" | "CREDIT_CARD",
  opts: { simulatedCardOutcome?: "approve" | "decline" } = {},
) {
  assertActive(actor);
  if (!adapter.supportedMethods.includes(method)) throw new AppError("VALIDATION", "Forma de pagamento indisponível.");

  // Decisão sob trava da linha do pedido: no máximo UMA tentativa ativa por pedido.
  // Sem a trava, cliques simultâneos criavam duas cobranças (PIX ou cartão).
  const decision = await db.$transaction(async (tx) => {
    const exists = await tx.order.findUnique({ where: { id: orderId }, select: { userId: true } });
    if (!exists) throw notFound("Pedido não encontrado.");
    if (exists.userId !== actor.id) throw forbidden();
    await lockOrder(tx, orderId);
    const order = await tx.order.findUniqueOrThrow({ where: { id: orderId }, include: { event: { select: { title: true, endsAt: true } }, organization: true } });
    await assertCheckoutReviewed(tx, order);
    if (order.status !== "PENDING_PAYMENT") throw invalidState("Este pedido não está aguardando pagamento.");
    if (order.expiresAt <= new Date()) throw new AppError("SALES_CLOSED", "A reserva expirou. Faça um novo pedido.");
    // Nenhuma cobrança nova (nem reexibir PIX) depois do término. Um pagamento já
    // iniciado que for confirmado depois segue o fluxo normal do webhook.
    if (hasEventEnded(order.event)) throw new AppError("SALES_CLOSED", "Este evento já foi encerrado.");
    if (order.totalCents === 0) throw invalidState("Pedido gratuito não requer pagamento.");
    if (order.isSimulated !== adapter.isSimulated) throw invalidState("Pedido criado com outro provedor de pagamento.");

    const active = await tx.payment.findMany({ where: { orderId, status: { in: ["PENDING", "PAID"] } }, orderBy: { createdAt: "asc" } });
    if (active.some((p) => p.status === "PAID")) throw invalidState("Este pedido já foi pago.");
    const pending = active.find((p) => p.status === "PENDING");
    if (pending) {
      // PIX pendente é reaproveitado (mesmo QR). Qualquer outra combinação aguardaria
      // uma tentativa em andamento — recusada para não gerar cobrança dupla.
      const samePix = pending.method === "PIX" && method === "PIX" && pending.provider === adapter.id;
      if (samePix && (pending.providerPaymentId || pending.checkoutUrl)) return { kind: "reuse", payment: pending } as const;
      // PIX ainda sendo criado por outra requisição (duplo clique): espera o id do
      // provedor fora da transação. Se a criação ficou incerta, não reaproveita.
      if (samePix && !pending.failureReason) return { kind: "await", paymentId: pending.id } as const;
      // Cartão pelo Checkout Pro: a tentativa pendente já tem página de pagamento; reaproveita.
      if (pending.method === method && pending.provider === adapter.id && pending.checkoutUrl) return { kind: "reuse", payment: pending } as const;
      throw invalidState(
        pending.method === "PIX"
          ? "Já existe um PIX gerado para este pedido. Conclua o pagamento ou aguarde a expiração da reserva."
          : "Já há um pagamento com cartão em processamento para este pedido. Aguarde o resultado.",
      );
    }
    const attempts = await tx.payment.count({ where: { orderId } });
    // Saldo devedor do organizador (valor fixo retido que o split deixou com ele) volta
    // para a plataforma somado ao marketplace_fee desta cobrança.
    const feeRecoveryCents = adapter.isSimulated ? 0 : await reserveFeeRecoveryCents(tx, order.organizationId, order);
    const payment = await tx.payment.create({
      data: {
        orderId,
        provider: adapter.id,
        method,
        amountCents: order.totalCents,
        feeRecoveryCents,
        isSimulated: adapter.isSimulated,
        idempotencyKey: `${orderId}:${method}:${attempts + 1}`,
      },
    });
    // O provedor pode exigir um prazo mínimo para o código PIX (Mercado Pago: 30 min), maior
    // que o resto da reserva. A reserva acompanha, para o comprador não pagar um código
    // válido de ingressos já liberados. O teto impede segurar estoque gerando PIX seguidos.
    let chargeExpiresAt = order.expiresAt;
    if (method === "PIX" && adapter.minPixValidityMs) {
      const pixUntil = Date.now() + adapter.minPixValidityMs;
      const cap = order.createdAt.getTime() + env().RESERVATION_MINUTES * 60_000 + adapter.minPixValidityMs;
      const reservedUntil = new Date(Math.max(order.expiresAt.getTime(), Math.min(pixUntil, cap)));
      if (reservedUntil > order.expiresAt) {
        // Trava do pedido já obtida: a liberação de vencidos relê expiresAt depois dela.
        await tx.order.update({ where: { id: orderId }, data: { expiresAt: reservedUntil } });
        await tx.ticketInventoryReservation.updateMany({ where: { orderId, status: "ACTIVE" }, data: { expiresAt: reservedUntil } });
      }
      chargeExpiresAt = new Date(Math.max(reservedUntil.getTime(), pixUntil));
    }
    return { kind: "new", payment, order, chargeExpiresAt } as const;
  }, TX_OPTIONS);
  if (decision.kind === "reuse") return guardReusedCheckout(db, adapter, decision.payment);
  if (decision.kind === "await") return awaitPixInFlight(db, decision.paymentId);
  const { payment, order, chargeExpiresAt } = decision;

  // Chamada externa FORA da transação; a chave de idempotência torna a repetição segura.
  let created;
  try {
    created = await adapter.createPayment({
      paymentId: payment.id,
      amountCents: order.totalCents,
      orderId: order.id,
      method,
      description: `${order.event.title} — pedido ${order.publicCode}`,
      payer: { email: order.buyerEmail, name: order.buyerName },
      expiresAt: chargeExpiresAt,
      idempotencyKey: payment.idempotencyKey,
      marketplace: {
        organizationId: order.organizationId,
        sellerAccountId: order.organization.paymentAccountExternalId,
        applicationFeeCents: order.commissionCents + payment.feeRecoveryCents,
      },
      simulatedCardOutcome: opts.simulatedCardOutcome,
    });
  } catch (err) {
    // Recusa nas verificações prévias: nenhuma cobrança pode existir no provedor.
    // Encerra a tentativa como falha (libera nova tentativa) com mensagem clara.
    if (err instanceof PaymentNotStartedError) {
      await db.payment.updateMany({ where: { id: payment.id, status: "PENDING" }, data: { status: "FAILED", failureReason: err.reason } });
      await audit(db, { actorUserId: actor.id, organizationId: order.organizationId, action: "payment.not_started", entityType: "Payment", entityId: payment.id, metadata: { method, reason: err.reason } });
      throw err;
    }
    // Uma falha de transporte não prova que o provedor deixou de cobrar.
    // Mantém a tentativa bloqueando novas cobranças até a reconciliação resolver a referência.
    await db.payment.updateMany({ where: { id: payment.id, status: "PENDING" }, data: { failureReason: "PROVIDER_CREATE_UNCERTAIN" } });
    if (err instanceof AppError) throw err;
    throw new AppError("PROVIDER_ERROR", "Estamos confirmando o pagamento com o provedor. Acompanhe seu pedido antes de tentar novamente.");
  }
  const updated = await db.payment.update({
    where: { id: payment.id },
    data: {
      providerPaymentId: created.providerPaymentId,
      providerPreferenceId: created.providerPreferenceId,
      providerRawStatus: created.rawStatus,
      pixCopyPaste: created.pixCopyPaste,
      pixQrCodeBase64: created.pixQrCodeBase64,
      checkoutUrl: created.checkoutUrl,
      providerExpiresAt: created.expiresAt ?? chargeExpiresAt,
    },
  });
  await audit(db, { actorUserId: actor.id, organizationId: order.organizationId, action: "payment.started", entityType: "Payment", entityId: payment.id, metadata: { method } });
  // Resultado síncrono (ex.: cartão) é revalidado na consulta autoritativa.
  if (created.status !== "PENDING" && created.providerPaymentId) await syncPaymentFromProvider(db, adapter, created.providerPaymentId);
  return db.payment.findUniqueOrThrow({ where: { id: updated.id } });
}

/**
 * Antes de devolver o comprador a um checkout hospedado já criado, confere se ele já
 * recebeu pagamento. Com o webhook atrasado, um pedido pago continuava pendente e
 * "Voltar ao pagamento" reabria a mesma preferência, permitindo cobrar de novo.
 * Sem resposta do provedor, recusa: reabrir às cegas arrisca cobrança dupla.
 */
async function guardReusedCheckout(db: Db, adapter: PaymentProviderAdapter, payment: Payment) {
  if (!payment.providerPreferenceId || !adapter.findCheckoutPayment) return payment;
  let snapshot: ProviderPaymentSnapshot | null;
  try {
    snapshot = await adapter.findCheckoutPayment(payment.idempotencyKey);
  } catch {
    throw new AppError("PROVIDER_ERROR", "Não foi possível conferir o pagamento com o provedor agora. Tente novamente em instantes.");
  }
  if (!snapshot || snapshot.status === "FAILED" || snapshot.status === "CANCELLED") return payment;
  await applyPaymentSnapshot(db, adapter, snapshot);
  throw invalidState(
    snapshot.status === "PENDING"
      ? "Há um pagamento em análise para este pedido. Acompanhe o resultado na página do pedido."
      : "Este pedido já foi pago. Acompanhe a confirmação na página do pedido.",
  );
}

const PIX_IN_FLIGHT_WAIT_MS = 10_000;
const PIX_IN_FLIGHT_POLL_MS = 100;

/**
 * Espera a requisição concorrente terminar de criar o PIX e devolve o mesmo
 * pagamento (mesmo QR). Só reaproveita quando o provedor confirmou a cobrança
 * (`providerPaymentId`); criação incerta, falha ou demora → recusa, sem nova cobrança.
 */
async function awaitPixInFlight(db: Db, paymentId: string) {
  const deadline = Date.now() + PIX_IN_FLIGHT_WAIT_MS;
  for (;;) {
    const p = await db.payment.findUniqueOrThrow({ where: { id: paymentId } });
    if ((p.providerPaymentId || p.checkoutUrl) && p.status !== "FAILED" && p.status !== "CANCELLED" && p.status !== "EXPIRED") return p;
    if (p.failureReason || p.status !== "PENDING" || Date.now() >= deadline) {
      throw invalidState("Já existe um PIX gerado para este pedido. Conclua o pagamento ou aguarde a expiração da reserva.");
    }
    await new Promise((r) => setTimeout(r, PIX_IN_FLIGHT_POLL_MS));
  }
}

/** Consulta o provedor e aplica o status retornado. */
export async function syncPaymentFromProvider(
  db: Db,
  adapter: PaymentProviderAdapter,
  providerPaymentId: string,
  providerAccountId?: string,
) {
  // Pagamento já conhecido: a conta é a da organização do pedido. A conta informada pelo
  // webhook (user_id) vem do corpo, que a assinatura do provedor não cobre; só é usada
  // quando ainda não há pagamento local com este id (ex.: Checkout Pro recém-aprovado).
  const payment = await db.payment.findFirst({
    where: { provider: adapter.id, providerPaymentId },
    select: { order: { select: { organizationId: true } } },
  });
  const snapshot = await adapter.getPayment(
    providerPaymentId,
    payment ? { organizationId: payment.order.organizationId } : { providerAccountId },
  );
  const outcome = await applyPaymentSnapshot(db, adapter, snapshot);
  await recordProviderRelease(db, adapter, snapshot);
  return outcome;
}

/**
 * Guarda o repasse informado pelo provedor (liberação do dinheiro na conta do vendedor e o
 * líquido recebido). Só informativo: não mexe no pedido, nos ingressos nem no razão. Grava
 * apenas quando algo mudou, para a reconciliação não reescrever a linha à toa.
 */
async function recordProviderRelease(db: Db, adapter: PaymentProviderAdapter, snapshot: ProviderPaymentSnapshot) {
  const r = snapshot.release;
  if (!r) return;
  const current = await db.payment.findFirst({
    where: { provider: adapter.id, providerPaymentId: snapshot.providerPaymentId },
    select: { id: true, providerReleaseAt: true, providerReleaseStatus: true, providerNetCents: true },
  });
  if (!current) return;
  const same = (current.providerReleaseAt?.getTime() ?? null) === (r.at?.getTime() ?? null) && current.providerReleaseStatus === r.status && current.providerNetCents === r.netCents;
  if (same) return;
  await db.payment.update({ where: { id: current.id }, data: { providerReleaseAt: r.at, providerReleaseStatus: r.status, providerNetCents: r.netCents } });
}

/**
 * Volta do checkout externo (Checkout Pro): o `payment_id` da URL é só uma pista.
 * O status vem da consulta autenticada ao provedor com a conta do vendedor deste
 * pedido, e só é aplicado se a referência externa do pagamento for uma tentativa
 * deste pedido (o valor é conferido em `applyPaymentSnapshot`). Também vincula o
 * id do pagamento, para as próximas consultas e a reconciliação.
 */
export async function confirmReturnedPayment(db: Db, adapter: PaymentProviderAdapter, actor: Actor, orderId: string, providerPaymentId: string) {
  if (!/^\d{1,24}$/.test(providerPaymentId)) return "ignored" as const;
  const order = await db.order.findUnique({ where: { id: orderId }, select: { userId: true, organizationId: true, payments: { where: { provider: adapter.id }, select: { id: true, status: true, providerPaymentId: true } } } });
  if (!order || order.userId !== actor.id) return "ignored" as const;
  const open = order.payments.some((p) => p.status === "PENDING" || p.providerPaymentId === providerPaymentId);
  if (!open) return "ignored" as const;
  const snapshot = await adapter.getPayment(providerPaymentId, { organizationId: order.organizationId });
  if (!snapshot.externalReference || !order.payments.some((p) => p.id === snapshot.externalReference)) return "ignored" as const;
  const outcome = await applyPaymentSnapshot(db, adapter, snapshot);
  await recordProviderRelease(db, adapter, snapshot);
  return outcome;
}

export type ApplyOutcome =
  | "unknown_payment"
  | "amount_mismatch"
  | "account_mismatch"
  | "paid"
  | "late_paid"
  | "late_payment_refund"
  | "already_processed"
  | "duplicate_payment"
  | "payment_failed"
  | "payment_expired"
  | "refunded"
  | "charged_back"
  | "disputed"
  | "dispute_resolved"
  | "no_change";

/** Aplica um snapshot autoritativo do provedor. Idempotente e seguro contra concorrência. */
export async function applyPaymentSnapshot(db: Db, adapter: PaymentProviderAdapter, snapshot: ProviderPaymentSnapshot): Promise<ApplyOutcome> {
  const linked = await db.payment.findUnique({
    where: { provider_providerPaymentId: { provider: adapter.id, providerPaymentId: snapshot.providerPaymentId } },
    select: { id: true, orderId: true, order: { select: { eventId: true, organizationId: true } } },
  });
  // A referência externa é o nosso Payment.id (uma tentativa = uma preferência do Checkout Pro).
  const ref = linked ?? await db.payment.findFirst({
    where: { id: snapshot.externalReference, provider: adapter.id },
    select: { id: true, orderId: true, order: { select: { eventId: true, organizationId: true } } },
  });
  if (!ref) return "unknown_payment";
  // O dinheiro precisa ter ido para a conta da organização do pedido. Sem isso, outra
  // conta conectada poderia criar um pagamento com a nossa referência externa e o valor
  // certo (o `user_id` do aviso nem é assinado) e emitir ingressos sem pagar o organizador.
  if (adapter.receivingAccountId) {
    const expected = await adapter.receivingAccountId(ref.order.organizationId);
    if (!expected || snapshot.collectorAccountId !== expected) {
      await audit(db, {
        organizationId: ref.order.organizationId,
        action: "payment.collector_mismatch",
        entityType: "Payment",
        entityId: ref.id,
        metadata: { providerPaymentId: snapshot.providerPaymentId, collector: snapshot.collectorAccountId ?? null, expected },
      });
      financeLog("error", "payment.collector_mismatch", { orderId: ref.orderId, paymentId: ref.id, providerPaymentId: snapshot.providerPaymentId }, {
        provider: adapter.id,
        status: snapshot.status,
      });
      return "account_mismatch";
    }
  }
  let followUpRefundId: string | null = null;

  // Pagamento aprovado de reserva ativa só converte reservado → vendido: trava compartilhada
  // do evento (orders.ts), sem fila atrás das compras. Os demais avisos, e o pagamento tardio
  // (estoque a recuperar), usam a exclusiva — o tardio é descoberto já travado e refeito.
  const apply = (exclusive: boolean) => db.$transaction(async (tx): Promise<ApplyOutcome> => {
    if (exclusive) await lockEvent(tx, ref.order.eventId);
    else await lockEventShared(tx, ref.order.eventId);
    await lockOrder(tx, ref.orderId);
    const payment = await tx.payment.findUniqueOrThrow({ where: { id: ref.id } });
    const unsettled = ["PENDING", "FAILED", "CANCELLED", "EXPIRED"].includes(payment.status);
    if (payment.providerPaymentId && payment.providerPaymentId !== snapshot.providerPaymentId) {
      // Outra tentativa no mesmo checkout: o comprador pode ter um cartão recusado e
      // depois pagar com saldo. Só a tentativa aprovada substitui a vinculada.
      if (snapshot.status !== "PAID") return "no_change";
      if (!unsettled) {
        // Segundo pagamento aprovado no mesmo checkout: vira um Payment próprio, marcado
        // para reembolso manual (aparece em /admin/pagamentos), fora do razão e do pedido.
        // Aviso simultâneo do mesmo pagamento já o criou (sob a mesma trava do pedido).
        const existing = await tx.payment.findUnique({ where: { provider_providerPaymentId: { provider: payment.provider, providerPaymentId: snapshot.providerPaymentId } }, select: { id: true } });
        if (existing) return "duplicate_payment";
        const duplicate = await tx.payment.create({
          data: {
            orderId: payment.orderId,
            provider: payment.provider,
            providerPaymentId: snapshot.providerPaymentId,
            providerPreferenceId: payment.providerPreferenceId,
            method: payment.method,
            status: "PAID",
            amountCents: snapshot.amountCents,
            providerRawStatus: snapshot.rawStatus,
            failureReason: DUPLICATE_PAYMENT_FLAG,
            isSimulated: payment.isSimulated,
            idempotencyKey: `${payment.idempotencyKey}:duplicate:${snapshot.providerPaymentId}`,
            paidAt: new Date(),
          },
        });
        await audit(tx, {
          action: "payment.duplicate_provider_payment",
          entityType: "Payment",
          entityId: duplicate.id,
          metadata: { attemptPaymentId: payment.id, providerPaymentId: snapshot.providerPaymentId },
        });
        return "duplicate_payment";
      }
      await tx.payment.update({ where: { id: payment.id }, data: { providerPaymentId: snapshot.providerPaymentId, failureReason: null } });
    } else if (!payment.providerPaymentId) {
      // Encerrada sem vínculo (ex.: reserva expirada): só um pagamento aprovado a reabre,
      // para nunca ignorar dinheiro recebido; o ramo PAID trata o pagamento tardio.
      if (payment.status !== "PENDING" && !(snapshot.status === "PAID" && unsettled)) return "no_change";
      await tx.payment.update({
        where: { id: payment.id },
        data: { providerPaymentId: snapshot.providerPaymentId },
      });
    }
    const order = await tx.order.findUniqueOrThrow({ where: { id: ref.orderId }, include: { items: true, commissionRule: true } });
    const now = new Date();

    // Pagamento duplicado já marcado: só acompanha o status no provedor (ex.: o admin
    // estornou no painel). Nunca mexe no pedido, nos ingressos nem no razão — o
    // pagamento válido do pedido é outro.
    if (payment.failureReason === DUPLICATE_PAYMENT_FLAG) {
      if (snapshot.status !== payment.status && ["REFUNDED", "CHARGED_BACK", "DISPUTED", "PAID"].includes(snapshot.status)) {
        await tx.payment.update({ where: { id: payment.id }, data: { status: snapshot.status, providerRawStatus: snapshot.rawStatus } });
        await audit(tx, { organizationId: order.organizationId, action: "payment.duplicate_status_changed", entityType: "Payment", entityId: payment.id, metadata: { status: snapshot.status } });
      }
      return "duplicate_payment";
    }

    if (snapshot.amountCents !== payment.amountCents || payment.amountCents !== order.totalCents) {
      await tx.payment.update({ where: { id: payment.id }, data: { failureReason: "AMOUNT_MISMATCH", providerRawStatus: snapshot.rawStatus } });
      await audit(tx, {
        organizationId: order.organizationId,
        action: "payment.amount_mismatch",
        entityType: "Payment",
        entityId: payment.id,
        metadata: { provider: snapshot.amountCents, expected: order.totalCents },
      });
      return "amount_mismatch";
    }

    const markPayment = (data: Prisma.PaymentUpdateInput) =>
      tx.payment.update({ where: { id: payment.id }, data: { providerRawStatus: snapshot.rawStatus, ...data } });

    if (payment.status === "PENDING" && snapshot.status === "PENDING" && payment.method === "PIX") {
      await tx.payment.update({ where: { id: payment.id }, data: {
        pixCopyPaste: snapshot.pixCopyPaste,
        pixQrCodeBase64: snapshot.pixQrCodeBase64,
        providerExpiresAt: snapshot.expiresAt,
      } });
    }
    const syncProcessingFee = async () => {
      // null = ainda desconhecida; nunca apaga uma taxa já confirmada.
      if (snapshot.processingFeeCents === null) return;
      await postProcessingFee(tx, order, payment.id, snapshot.processingFeeCents, order.commissionRule?.processingFeeBearer ?? "ORGANIZER");
      if (payment.processingFeeCents !== snapshot.processingFeeCents) {
        await tx.payment.update({ where: { id: payment.id }, data: { processingFeeCents: snapshot.processingFeeCents } });
      }
    };

    /**
     * Estorno parcial feito fora do site (painel do provedor): o pagamento segue aprovado, com
     * `refundedCents` acima dos reembolsos registrados aqui. Não cria reembolso sozinho (não se
     * sabe quais ingressos): marca para revisão manual e avisa. Desmarca quando os reembolsos
     * do site alcançam o valor estornado no provedor.
     */
    const flagUntrackedProviderRefund = async () => {
      if (snapshot.refundedCents == null) return;
      const tracked = await tx.refund.aggregate({ where: { orderId: order.id, status: { in: ["SUCCEEDED", "PROCESSING"] } }, _sum: { amountCents: true } });
      const trackedCents = tracked._sum.amountCents ?? 0;
      const untracked = snapshot.refundedCents > trackedCents;
      if (!untracked) {
        if (payment.failureReason === UNTRACKED_PROVIDER_REFUND_FLAG) await tx.payment.update({ where: { id: payment.id }, data: { failureReason: null } });
        return;
      }
      if (payment.failureReason === UNTRACKED_PROVIDER_REFUND_FLAG) return;
      await tx.payment.update({ where: { id: payment.id }, data: { failureReason: UNTRACKED_PROVIDER_REFUND_FLAG } });
      await audit(tx, {
        organizationId: order.organizationId,
        action: "payment.untracked_provider_refund",
        entityType: "Payment",
        entityId: payment.id,
        metadata: { providerRefundedCents: snapshot.refundedCents, trackedCents },
      });
      financeLog("error", "payment.untracked_provider_refund", { orderId: order.id, paymentId: payment.id }, { providerRefundedCents: snapshot.refundedCents, trackedCents });
    };

    switch (snapshot.status) {
      case "PAID": {
        if (payment.status === "DISPUTED") {
          await syncProcessingFee();
          await markPayment({ status: "PAID" });
          if (order.status === "DISPUTED") {
            await tx.order.update({ where: { id: order.id }, data: { status: "PAID" } });
          }
          await audit(tx, { organizationId: order.organizationId, action: "payment.dispute_resolved", entityType: "Payment", entityId: payment.id });
          return "dispute_resolved";
        }
        const wasPaid = payment.status === "PAID";
        if (!wasPaid) {
          if (!["PENDING", "FAILED", "EXPIRED", "CANCELLED"].includes(payment.status)) return "no_change";
          await markPayment({ status: "PAID", paidAt: now });
        }
        if (["PAID", "REFUND_PENDING", "REFUNDED", "DISPUTED"].includes(order.status)) {
          // Também conta o que já foi devolvido ou contestado: o pedido foi pago por outra cobrança.
          const paidByOther = await tx.payment.count({ where: { orderId: order.id, status: { in: ["PAID", "REFUNDED", "DISPUTED", "CHARGED_BACK"] }, NOT: { id: payment.id } } });
          if (!wasPaid && paidByOther > 0) {
            // Segundo pagamento para o mesmo pedido: sinaliza para reembolso manual.
            await markPayment({ failureReason: DUPLICATE_PAYMENT_FLAG });
            await audit(tx, { organizationId: order.organizationId, action: "payment.duplicate", entityType: "Payment", entityId: payment.id });
            return "duplicate_payment";
          }
          if (wasPaid) {
            await syncProcessingFee();
            await flagUntrackedProviderRefund();
          }
          return "already_processed";
        }
        let result: ApplyOutcome = "paid";
        if (order.status === "PENDING_PAYMENT") {
          await finalizePaidOrderTx(tx, order, now);
        } else if (!exclusive) {
          throw new NeedsExclusiveEventLock();
        } else if (await acquireLateInventoryTx(tx, order, now)) {
          result = "late_paid";
        } else {
          await tx.order.update({ where: { id: order.id }, data: { status: "REFUND_PENDING", paidAt: now } });
          const refund = await tx.refund.upsert({
            where: { idempotencyKey: `refund:${order.id}:late-payment` },
            create: {
              orderId: order.id,
              paymentId: payment.id,
              amountCents: order.totalCents,
              reason: "LATE_PAYMENT_NO_INVENTORY",
              idempotencyKey: `refund:${order.id}:late-payment`,
              note: "Pagamento confirmado após expiração da reserva, sem estoque disponível ou com o evento já encerrado.",
            },
            update: {},
          });
          followUpRefundId = refund.id;
          result = "late_payment_refund";
        }
        await postSale(tx, order, payment.id);
        await syncProcessingFee();
        await audit(tx, { organizationId: order.organizationId, action: `payment.${result}`, entityType: "Order", entityId: order.id, metadata: { paymentId: payment.id } });
        return result;
      }
      case "FAILED":
      case "CANCELLED": {
        if (payment.status !== "PENDING") return "no_change";
        await markPayment({ status: snapshot.status, failureReason: snapshot.rawStatus });
        // O pedido continua reservado até expiresAt, permitindo nova tentativa.
        return "payment_failed";
      }
      case "EXPIRED": {
        if (payment.status !== "PENDING") return "no_change";
        await markPayment({ status: "EXPIRED" });
        const stillPending = await tx.payment.count({ where: { orderId: order.id, status: "PENDING", NOT: { id: payment.id } } });
        if (order.status === "PENDING_PAYMENT" && !stillPending) await releaseOrderTx(tx, order.id, "EXPIRED", "payment_expired", now);
        return "payment_expired";
      }
      case "REFUNDED": {
        if (payment.status === "CHARGED_BACK") return "no_change";
        // Já estornado aqui (ex.: pelo nosso reembolso): só acompanha a tarifa que o
        // provedor devolveu no estorno (o lançamento é por diferença, sem duplicar).
        if (payment.status === "REFUNDED") {
          await syncProcessingFee();
          return "no_change";
        }
        // Estorno total no provedor: conclui o reembolso em aberto (integral ou parcial)
        // e, se ainda sobrarem ingressos, um integral pelo restante.
        const open = await tx.refund.findFirst({ where: { orderId: order.id, status: { in: OPEN_REFUND_STATUSES } } });
        if (open) await confirmRefundTx(tx, open.id, now);
        const after = await tx.order.findUniqueOrThrow({ where: { id: order.id }, select: { status: true } });
        if (after.status !== "REFUNDED") {
          const refund = await tx.refund.upsert({
            where: { idempotencyKey: `refund:${order.id}:provider-initiated` },
            create: {
              orderId: order.id,
              paymentId: payment.id,
              amountCents: order.totalCents - (await partialRefundCents(tx, order.id)),
              reason: "ADMIN",
              idempotencyKey: `refund:${order.id}:provider-initiated`,
              note: "Reembolso iniciado diretamente no provedor.",
            },
            update: {},
          });
          await confirmRefundTx(tx, refund.id, now);
        }
        await syncProcessingFee();
        return "refunded";
      }
      case "CHARGED_BACK": {
        if (payment.status === "CHARGED_BACK" || payment.status === "REFUNDED") return "no_change";
        await markPayment({ status: "CHARGED_BACK" });
        await tx.issuedTicket.updateMany({
          where: { orderId: order.id, status: "VALID" },
          data: { status: "REVOKED", revokedAt: now, revocationReason: "CHARGEBACK" },
        });
        await closePendingTransfersTx(tx, { orderId: order.id }, "Pagamento contestado (chargeback)", now);
        // Reembolsos ainda não enviados ao provedor deixam de valer: o dinheiro volta pela
        // contestação. Um em PROCESSING (já enviado) é barrado em processRefund/resumeRefund.
        const closedRefunds = await tx.refund.updateMany({
          where: { orderId: order.id, status: { in: ["AWAITING_APPROVAL", "REQUESTED", "FAILED"] } },
          data: { status: "REJECTED", processedAt: now, note: "CHARGEBACK: pagamento contestado; o valor volta ao comprador pela contestação." },
        });
        await tx.order.update({ where: { id: order.id }, data: { status: "DISPUTED" } });
        // Política padrão: perda do chargeback é do organizador (comissão retida). Revisão necessária.
        // Reembolsos parciais já concluídos saíram do razão: o chargeback estorna só o restante.
        const partials = await tx.refund.aggregate({ where: { orderId: order.id, partial: true, status: "SUCCEEDED" }, _sum: { amountCents: true } });
        const chargedCents = order.totalCents - (partials._sum.amountCents ?? 0);
        if (chargedCents > 0) await postReversal(tx, "CHARGEBACK", { ...order, totalCents: chargedCents }, { paymentId: payment.id, returnCommission: false });
        await audit(tx, { organizationId: order.organizationId, action: "payment.charged_back", entityType: "Order", entityId: order.id, ...(closedRefunds.count ? { metadata: { refundsClosed: closedRefunds.count } } : {}) });
        return "charged_back";
      }
      case "DISPUTED": {
        if (payment.status !== "PAID") return "no_change";
        await markPayment({ status: "DISPUTED" });
        if (order.status === "PAID") await tx.order.update({ where: { id: order.id }, data: { status: "DISPUTED" } });
        await audit(tx, { organizationId: order.organizationId, action: "payment.disputed", entityType: "Order", entityId: order.id });
        return "disputed";
      }
      default:
        return "no_change";
    }
  }, TX_OPTIONS);
  let outcome: ApplyOutcome;
  try {
    outcome = await apply(snapshot.status !== "PAID");
  } catch (error) {
    if (!(error instanceof NeedsExclusiveEventLock)) throw error;
    followUpRefundId = null;
    outcome = await apply(true);
  }

  if (followUpRefundId) await processRefund(db, adapter, followUpRefundId);
  if (outcome === "paid" || outcome === "late_paid") notifyOrderPaid(db, ref.orderId);
  return outcome;
}

/**
 * Processa um webhook: verifica assinatura, registra o evento (idempotente) e
 * consulta o provedor. Retorna o status HTTP a responder.
 */
/** Falha ao consultar um aviso de conta alheia ao app: não há o que processar nem alertar. */
export async function isForeignWebhook(adapter: PaymentProviderAdapter, providerPaymentId: string, payload: unknown) {
  if (!adapter.isForeignWebhook) return false;
  return adapter.isForeignWebhook({ providerPaymentId, payload }).catch(() => false);
}

export async function handlePaymentWebhook(db: Db, adapter: PaymentProviderAdapter, req: WebhookRequest): Promise<{ status: number; body: string }> {
  const verification = await adapter.verifyWebhook(req);
  if (!verification.valid) {
    // Ignorado: nada é lido nem gravado a partir dele.
    if (verification.ignore) return { status: 200, body: "ignored" };
    console.warn(`[webhook:${adapter.id}] rejeitado: ${verification.reason}`);
    return { status: 401, body: "invalid signature" };
  }
  const key = { provider_externalEventId: { provider: adapter.id, externalEventId: verification.externalEventId } };
  const existing = await db.paymentWebhookEvent.findUnique({ where: key });
  if (existing?.processedAt) return { status: 200, body: "duplicate" };
  const record = existing
    ? await db.paymentWebhookEvent.update({ where: { id: existing.id }, data: { attempts: { increment: 1 } } })
    : await db.paymentWebhookEvent
        .create({
          data: {
            provider: adapter.id,
            externalEventId: verification.externalEventId,
            eventType: verification.eventType,
            providerPaymentId: verification.providerPaymentId,
            payload: verification.payload as Prisma.InputJsonValue,
          },
        })
        .catch(async () => db.paymentWebhookEvent.findUniqueOrThrow({ where: key }));

  if (!verification.providerPaymentId) {
    await db.paymentWebhookEvent.update({ where: { id: record.id }, data: { processedAt: new Date(), processingResult: "ignored_no_payment" } });
    return { status: 200, body: "ignored" };
  }
  try {
    const outcome = await syncPaymentFromProvider(db, adapter, verification.providerPaymentId, verification.providerAccountId);
    await db.paymentWebhookEvent.update({ where: { id: record.id }, data: { processedAt: new Date(), processingResult: outcome, error: null } });
    return { status: 200, body: outcome };
  } catch (err) {
    if (await isForeignWebhook(adapter, verification.providerPaymentId, verification.payload)) {
      await db.paymentWebhookEvent.update({ where: { id: record.id }, data: { processedAt: new Date(), processingResult: "ignored_unknown_account", error: null } });
      return { status: 200, body: "ignored" };
    }
    await db.paymentWebhookEvent.update({ where: { id: record.id }, data: { error: String(err).slice(0, 1000) } });
    const local = await db.payment
      .findFirst({ where: { provider: adapter.id, providerPaymentId: verification.providerPaymentId }, select: { id: true, orderId: true } })
      .catch(() => null);
    financeLog("error", "webhook.processing_failed", { orderId: local?.orderId, paymentId: local?.id, providerPaymentId: verification.providerPaymentId }, {
      provider: adapter.id,
      webhookEventId: record.id,
      message: String(err).slice(0, 300),
    });
    // 500 faz o provedor reenviar; o processamento é idempotente.
    return { status: 500, body: "processing error" };
  }
}
