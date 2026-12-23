// PIX gerado no site: o provedor exige validade mínima do código, então a reserva é
// estendida junto (nunca um código válido para ingressos já liberados).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PaymentNotStartedError, type PaymentProviderAdapter } from "@/server/payments/types";
import { expireStaleOrders } from "@/server/services/orders";
import { startPayment } from "@/server/services/payments";
import { checkFinancialInvariants, reconcileOrderPayments } from "@/server/services/reconciliation";
import { adapter, buy, db, makeEvent, makeOrg, makeUser, resetDb, ticketType } from "../support/fixtures";

beforeEach(resetDb);

const MIN = 60_000;
const VALIDITY = 31 * MIN;

/** Simulado com a validade mínima do Mercado Pago. */
function pixAdapter(over: Partial<PaymentProviderAdapter> = {}): PaymentProviderAdapter {
  return {
    id: adapter.id,
    isSimulated: true,
    supportedMethods: adapter.supportedMethods,
    minPixValidityMs: VALIDITY,
    createPayment: adapter.createPayment.bind(adapter),
    getPayment: adapter.getPayment.bind(adapter),
    refundPayment: adapter.refundPayment.bind(adapter),
    verifyWebhook: adapter.verifyWebhook.bind(adapter),
    findPaymentByReference: adapter.findPaymentByReference.bind(adapter),
    ...over,
  };
}

async function setup() {
  const event = await makeEvent(await makeOrg(await makeUser()), { tickets: [{ priceCents: 5000, quantityTotal: 2 }] });
  const buyer = await makeUser();
  const order = await buy(buyer, event.id, [{ ticketTypeId: event.ticketTypes[0].id, quantity: 1 }]);
  return { buyer, order, tt: event.ticketTypes[0].id };
}
const load = (id: string) => db.order.findUniqueOrThrow({ where: { id }, include: { reservations: true, payments: { orderBy: { createdAt: "asc" } } } });

describe("reserva estendida ao gerar o PIX", () => {
  it("pedido, reserva e código vencem juntos, e o estoque só volta depois disso", async () => {
    const { buyer, order, tt } = await setup();
    const before = Date.now();
    const payment = await startPayment(db, pixAdapter(), buyer, order.id, "PIX");
    const o = await load(order.id);
    expect(o.expiresAt.getTime()).toBeGreaterThanOrEqual(before + VALIDITY);
    expect(o.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + VALIDITY);
    expect(o.reservations.map((r) => r.expiresAt)).toEqual([o.expiresAt]);
    expect(payment.providerExpiresAt).toEqual(o.expiresAt);
    expect(await expireStaleOrders(db, new Date(before + 16 * MIN))).toBe(0);
    expect((await ticketType(tt)).quantityReserved).toBe(1);
    expect(await expireStaleOrders(db, new Date(Date.now() + VALIDITY + MIN))).toBe(1);
    expect((await ticketType(tt)).quantityReserved).toBe(0);
    expect(await checkFinancialInvariants(db)).toEqual([]);
  });

  it("clicar de novo reaproveita o código e não estende outra vez; cartão não estende", async () => {
    const { buyer, order } = await setup();
    const first = await startPayment(db, pixAdapter(), buyer, order.id, "PIX");
    const { expiresAt } = await load(order.id);
    expect((await startPayment(db, pixAdapter(), buyer, order.id, "PIX")).id).toBe(first.id);
    expect((await load(order.id)).expiresAt).toEqual(expiresAt);

    const other = await setup();
    await startPayment(db, pixAdapter(), other.buyer, other.order.id, "CREDIT_CARD");
    expect((await load(other.order.id)).expiresAt).toEqual(other.order.expiresAt);
  });

  it("tentativas recusadas em sequência não seguram o estoque além do teto", async () => {
    const { buyer, order } = await setup();
    const refused = pixAdapter({ createPayment: vi.fn(async () => { throw new PaymentNotStartedError("PIX_REJECTED", "recusado"); }) });
    // Pedido criado há 40 min, com a reserva já estendida uma vez.
    const createdAt = new Date(Date.now() - 40 * MIN);
    await db.order.update({ where: { id: order.id }, data: { createdAt, expiresAt: new Date(Date.now() + 2 * MIN) } });
    await expect(startPayment(db, refused, buyer, order.id, "PIX")).rejects.toMatchObject({ reason: "PIX_REJECTED" });
    const o = await load(order.id);
    expect(o.expiresAt).toEqual(new Date(createdAt.getTime() + 15 * MIN + VALIDITY));
    expect(o.payments[0]).toMatchObject({ status: "FAILED", failureReason: "PIX_REJECTED" });
  });

  it("resposta perdida: a página recupera o QR code sem criar outra cobrança", async () => {
    const { buyer, order } = await setup();
    const create = vi.fn(async (input: Parameters<PaymentProviderAdapter["createPayment"]>[0]) => {
      await adapter.createPayment(input);
      throw new Error("resposta perdida");
    });
    const a = pixAdapter({ createPayment: create as never });
    await expect(startPayment(db, a, buyer, order.id, "PIX")).rejects.toMatchObject({ code: "PROVIDER_ERROR" });
    expect(await reconcileOrderPayments(db, a, order.id)).not.toBe("unavailable");
    const o = await load(order.id);
    expect(o.payments).toHaveLength(1);
    expect(o.payments[0]).toMatchObject({ status: "PENDING", failureReason: null, pixCopyPaste: expect.stringContaining("SIMULADO") });
    expect(create).toHaveBeenCalledTimes(1);
    expect(await db.simulatedProviderPayment.count()).toBe(1);
  });
});
