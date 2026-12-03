// Regressões da auditoria financeira (reembolsos × cancelamento × chargeback × estorno fora do site).
import { beforeEach, describe, expect, it } from "vitest";
import type { PaymentProviderAdapter } from "@/server/payments/types";
import { UNTRACKED_PROVIDER_REFUND_FLAG } from "@/server/payments/types";
import { cancelEvent } from "@/server/services/cancellation";
import { listPaymentsForReview } from "@/server/services/admin-oversight";
import { operationalHealth } from "@/server/services/ops-health";
import { applyPaymentSnapshot, syncPaymentFromProvider } from "@/server/services/payments";
import { checkFinancialInvariants } from "@/server/services/reconciliation";
import { adminRestoreAfterFailedRefund, listFailedRefunds, requestCustomerRefund, resumeRefund, retryFailedRefunds } from "@/server/services/refunds";
import { adapter, buyAndPay, db, makeEvent, makeOrg, makeUser, resetDb } from "../support/fixtures";

beforeEach(resetDb);

async function paidOrder(quantity = 2) {
  const owner = await makeUser();
  const org = await makeOrg(owner);
  const event = await makeEvent(org, { tickets: [{ priceCents: 10000, quantityTotal: 20 }] });
  const buyer = await makeUser();
  const { order, payment } = await buyAndPay(buyer, event.id, [{ ticketTypeId: event.ticketTypes[0].id, quantity }]);
  const admin = await makeUser({ admin: true });
  await db.user.update({ where: { id: admin.id }, data: { adminRoles: ["SUPER_ADMIN"] } });
  return { owner, event, buyer, order, payment, admin: { ...admin, adminRoles: ["SUPER_ADMIN" as const] } };
}

async function customerFunds(orderId: string) {
  const rows = await db.financialLedgerEntry.findMany({ where: { orderId, account: "CUSTOMER_FUNDS" } });
  return rows.reduce((s, r) => s + (r.direction === "DEBIT" ? r.amountCents : -r.amountCents), 0);
}

const withRefund = (refundPayment: PaymentProviderAdapter["refundPayment"]) => {
  const a = Object.create(adapter) as PaymentProviderAdapter;
  a.refundPayment = refundPayment;
  return a;
};
const failing = withRefund(async () => ({ providerRefundId: "sim-falha", status: "FAILED" }));
const pending = withRefund(async () => ({ providerRefundId: "sim-pendente", status: "PENDING" }));

describe("parcial com falha e cancelamento do evento", () => {
  it("o parcial continua na fila, é reprocessado e o comprador recebe tudo", async () => {
    const { event, buyer, order, admin } = await paidOrder();
    const tickets = await db.issuedTicket.findMany({ where: { orderId: order.id } });
    const partial = await requestCustomerRefund(db, failing, buyer, order.id, new Date(), [tickets[0].id]);
    expect(partial).toMatchObject({ status: "FAILED", partial: true, amountCents: 10000 });

    await cancelEvent(db, adapter, admin, event.id, "chuva", { asAdmin: true });
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("REFUNDED");

    // Visível para o admin (sem opção de restaurar) e para a retentativa automática.
    const queue = await listFailedRefunds(db, admin);
    expect(queue.find((r) => r.refundId === partial.id)?.restoreBlockedReason).toMatch(/já foi reembolsado/);
    await expect(adminRestoreAfterFailedRefund(db, adapter, admin, partial.id, "teste")).rejects.toThrow();
    const report = await retryFailedRefunds(db, adapter, new Date(Date.now() + 86_400_000));
    expect(report.succeeded).toBe(1);

    const refunds = await db.refund.findMany({ where: { orderId: order.id, status: "SUCCEEDED" } });
    expect(refunds.reduce((s, r) => s + r.amountCents, 0)).toBe(order.totalCents);
    expect(await customerFunds(order.id)).toBe(0);
    expect(await checkFinancialInvariants(db)).toEqual([]);
  });
});

describe("chargeback com reembolso em aberto", () => {
  it("reembolso já enviado (PROCESSING) é barrado: não estorna de novo nem lança no razão", async () => {
    const { buyer, order, payment } = await paidOrder();
    const refund = await requestCustomerRefund(db, pending, buyer, order.id, new Date());
    expect(refund.status).toBe("PROCESSING");

    const snap = await adapter.getPayment(payment.providerPaymentId!);
    await applyPaymentSnapshot(db, adapter, { ...snap, status: "CHARGED_BACK", rawStatus: "charged_back" });
    expect(await customerFunds(order.id)).toBe(0);

    let called = false;
    const spy = withRefund(async (input) => {
      called = true;
      return adapter.refundPayment(input);
    });
    expect(await resumeRefund(db, spy, refund.id)).toBe("FAILED");
    expect(called).toBe(false);
    expect(await db.refund.findUniqueOrThrow({ where: { id: refund.id } })).toMatchObject({ status: "FAILED", note: expect.stringMatching(/^CHARGEBACK_CONFLICT/) });
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("DISPUTED");
    expect(await customerFunds(order.id)).toBe(0);
    expect(await checkFinancialInvariants(db)).toEqual([]);
  });

  it("reembolso ainda não enviado (FAILED) é encerrado pelo chargeback", async () => {
    const { buyer, order, payment } = await paidOrder();
    const refund = await requestCustomerRefund(db, failing, buyer, order.id, new Date());
    expect(refund.status).toBe("FAILED");
    const snap = await adapter.getPayment(payment.providerPaymentId!);
    await applyPaymentSnapshot(db, adapter, { ...snap, status: "CHARGED_BACK", rawStatus: "charged_back" });
    expect(await db.refund.findUniqueOrThrow({ where: { id: refund.id } })).toMatchObject({ status: "REJECTED", note: expect.stringMatching(/^CHARGEBACK/) });
    expect(await customerFunds(order.id)).toBe(0);
  });

  it("o verificador acusa pedido com mais estornado do que recebido", async () => {
    const { order } = await paidOrder();
    await db.financialLedgerEntry.create({
      data: { idempotencyKey: `teste:${order.id}`, type: "ADJUSTMENT", account: "CUSTOMER_FUNDS", direction: "CREDIT", amountCents: order.totalCents + 1, organizationId: order.organizationId, orderId: order.id, description: "teste", isSimulated: true },
    });
    const violations = await checkFinancialInvariants(db);
    expect(violations.find((v) => v.code === "NEGATIVE_CUSTOMER_FUNDS")?.ids).toContain(order.id);
  });
});

describe("estorno parcial feito direto no provedor", () => {
  it("marca o pagamento para revisão, alerta, e desmarca quando o site registra o reembolso", async () => {
    const { buyer, order, payment, admin } = await paidOrder();
    await adapter.refundPayment({ providerPaymentId: payment.providerPaymentId!, amountCents: 10000, idempotencyKey: "painel" });
    await syncPaymentFromProvider(db, adapter, payment.providerPaymentId!);

    expect(await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).toMatchObject({ status: "PAID", failureReason: UNTRACKED_PROVIDER_REFUND_FLAG });
    expect((await listPaymentsForReview(db, admin)).map((p) => p.id)).toContain(payment.id);
    expect((await operationalHealth(db)).find((c) => c.code === "PAYMENT_NEEDS_MANUAL_REFUND")?.count).toBe(1);
    // O pedido continua pago e válido: segue saindo nos pedidos pagos.
    expect((await db.order.findUniqueOrThrow({ where: { id: order.id }, include: { payments: true } })).status).toBe("PAID");
    // Repetir a sincronização não duplica o aviso.
    await syncPaymentFromProvider(db, adapter, payment.providerPaymentId!);
    expect(await db.auditLog.count({ where: { action: "payment.untracked_provider_refund", entityId: payment.id } })).toBe(1);

    // O admin registra o reembolso de um ingresso no site (o provedor simulado não estorna além do pago).
    const ticket = await db.issuedTicket.findFirstOrThrow({ where: { orderId: order.id } });
    await db.refund.create({ data: { orderId: order.id, paymentId: payment.id, amountCents: 10000, partial: true, reason: "ADMIN", status: "SUCCEEDED", idempotencyKey: `teste:${order.id}` } });
    await db.issuedTicket.update({ where: { id: ticket.id }, data: { refundId: (await db.refund.findFirstOrThrow({ where: { orderId: order.id } })).id } });
    await syncPaymentFromProvider(db, adapter, payment.providerPaymentId!);
    expect((await db.payment.findUniqueOrThrow({ where: { id: payment.id } })).failureReason).toBeNull();
    void buyer;
  });
});
