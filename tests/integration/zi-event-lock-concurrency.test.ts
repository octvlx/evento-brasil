// A1: confirmação de pagamento roda junto com compras do mesmo evento (trava
// compartilhada), sem vender além do estoque, sem ingresso duplicado e sem deadlock.
import { beforeEach, describe, expect, it } from "vitest";
import { adapter, buy, db, makeEvent, makeOrg, makeUser, orderInput, resetDb } from "../support/fixtures";
import { createCoupon } from "@/server/services/coupons";
import { createOrder } from "@/server/services/orders";
import { handlePaymentWebhook, startPayment } from "@/server/services/payments";

beforeEach(resetDb);

const couponInput = { code: "A1CUPOM", discountType: "PERCENT" as const, percentBps: 1000, amountCents: null, validFromLocal: "", validUntilLocal: "", maxUses: null, maxUsesPerUser: null, ticketTypeIds: [] };

describe("A1 — trava do evento na compra e na confirmação", () => {
  it("confirmações e compras simultâneas não vendem além do estoque nem duplicam ingressos", async () => {
    const owner = await makeUser();
    const event = await makeEvent(await makeOrg(owner), {
      capacity: 24,
      tickets: [
        { priceCents: 5000, quantityTotal: 12, maxPerOrder: 4 },
        { priceCents: 8000, quantityTotal: 12, maxPerOrder: 4 },
      ],
    });
    const [a, b] = event.ticketTypes;
    await createCoupon(db, owner, event.id, couponInput);
    const withCoupon = (items: { ticketTypeId: string; quantity: number }[]) => orderInput(event.id, items, { couponCode: couponInput.code });

    // 8 pedidos (12 ingressos, os dois tipos, com cupom) com PIX aprovado no provedor, aguardando o aviso.
    const hooks = [];
    for (let i = 0; i < 8; i++) {
      const buyer = await makeUser();
      const items = i % 2 ? [{ ticketTypeId: a.id, quantity: 1 }, { ticketTypeId: b.id, quantity: 1 }] : [{ ticketTypeId: b.id, quantity: 1 }, { ticketTypeId: a.id, quantity: 1 }];
      const order = await createOrder(db, buyer, withCoupon(i < 4 ? items : items.slice(0, 1)), { providerIsSimulated: true });
      const payment = await startPayment(db, adapter, buyer, order.id, "PIX");
      hooks.push(await adapter.simulate(payment.providerPaymentId!, "approve"));
    }
    // 3 reservas vencidas (com cupom): a primeira compra concorrente as libera.
    for (let i = 0; i < 3; i++) {
      const order = await createOrder(db, await makeUser(), withCoupon([{ ticketTypeId: a.id, quantity: 1 }, { ticketTypeId: b.id, quantity: 1 }]), { providerIsSimulated: true });
      const past = new Date(Date.now() - 60_000);
      await db.order.update({ where: { id: order.id }, data: { expiresAt: past } });
      await db.ticketInventoryReservation.updateMany({ where: { orderId: order.id }, data: { expiresAt: past } });
    }

    // Em paralelo: os 8 avisos e 20 compras (2 ingressos cada) disputando os 12 lugares restantes.
    const buyers = await Promise.all(Array.from({ length: 20 }, () => makeUser()));
    const results = await Promise.allSettled([
      ...hooks.map((hook) => handlePaymentWebhook(db, adapter, hook)),
      ...buyers.map((buyer, i) => createOrder(db, buyer, withCoupon(i % 2 ? [{ ticketTypeId: a.id, quantity: 1 }, { ticketTypeId: b.id, quantity: 1 }] : [{ ticketTypeId: (i % 4 ? a : b).id, quantity: 2 }]), { providerIsSimulated: true })),
    ]);

    const webhooks = results.slice(0, hooks.length);
    expect(webhooks.map((r) => (r.status === "fulfilled" ? r.value : r.reason))).toEqual(hooks.map(() => ({ status: 200, body: "paid" })));
    const purchases = results.slice(hooks.length);
    // Só falha por falta de estoque (nunca deadlock ou erro de trava).
    for (const r of purchases) if (r.status === "rejected") expect(r.reason).toMatchObject({ code: "SOLD_OUT" });
    const placed = purchases.filter((r) => r.status === "fulfilled").length;
    expect(placed).toBe(6);

    const types = await db.ticketType.findMany({ where: { eventId: event.id } });
    for (const t of types) expect(t.quantityReserved + t.quantitySold).toBeLessThanOrEqual(t.quantityTotal);
    expect(types.reduce((s, t) => s + t.quantitySold, 0)).toBe(12);
    expect(types.reduce((s, t) => s + t.quantityReserved + t.quantitySold, 0)).toBe(24);
    // Contadores batem com as reservas e os ingressos emitidos (um por unidade paga).
    for (const t of types) {
      const active = await db.ticketInventoryReservation.aggregate({ where: { ticketTypeId: t.id, status: "ACTIVE" }, _sum: { quantity: true } });
      expect(active._sum.quantity ?? 0).toBe(t.quantityReserved);
      expect(await db.issuedTicket.count({ where: { ticketTypeId: t.id } })).toBe(t.quantitySold);
    }
    const coupon = await db.coupon.findFirstOrThrow({ where: { code: couponInput.code } });
    expect(coupon).toMatchObject({ timesRedeemed: 8, timesReserved: placed });
    expect(await db.order.count({ where: { eventId: event.id, status: "EXPIRED" } })).toBe(3);
  });

  it("a confirmação não espera a trava de uma compra em andamento; o pagamento tardio espera", async () => {
    const owner = await makeUser();
    const event = await makeEvent(await makeOrg(owner), { capacity: 10, tickets: [{ priceCents: 5000, quantityTotal: 10 }] });
    const tt = event.ticketTypes[0];
    const pending = async () => {
      const buyer = await makeUser();
      const order = await buy(buyer, event.id, [{ ticketTypeId: tt.id, quantity: 1 }]);
      const payment = await startPayment(db, adapter, buyer, order.id, "PIX");
      return { order, hook: await adapter.simulate(payment.providerPaymentId!, "approve") };
    };
    const active = await pending();
    const late = await pending();
    await db.order.update({ where: { id: late.order.id }, data: { status: "EXPIRED" } });
    await db.ticketInventoryReservation.updateMany({ where: { orderId: late.order.id }, data: { status: "RELEASED" } });
    await db.ticketType.update({ where: { id: tt.id }, data: { quantityReserved: { decrement: 1 } } });

    // Segura a trava de compra (FOR NO KEY UPDATE) do evento, como createOrder no meio da transação.
    let release!: () => void;
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const holder = db.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${event.id} FOR NO KEY UPDATE`;
        locked();
        await new Promise<void>((r) => (release = r));
      },
      { timeout: 30_000 },
    );
    await isLocked;
    const timeout = (ms: number) => new Promise<"blocked">((r) => setTimeout(() => r("blocked"), ms));
    try {
      const started = Date.now();
      const normal = await Promise.race([handlePaymentWebhook(db, adapter, active.hook), timeout(5_000)]);
      expect(normal).toEqual({ status: 200, body: "paid" });
      expect(Date.now() - started).toBeLessThan(5_000);
      // Tardio precisa recuperar estoque: refaz com a trava exclusiva e espera a compra.
      const latePromise = handlePaymentWebhook(db, adapter, late.hook);
      expect(await Promise.race([latePromise.then(() => "done" as const), timeout(1_500)])).toBe("blocked");
      release();
      await holder;
      expect(await latePromise).toEqual({ status: 200, body: "late_paid" });
    } finally {
      release();
      await holder.catch(() => {});
    }
    expect(await db.issuedTicket.count({ where: { eventId: event.id } })).toBe(2);
    expect(await db.ticketType.findUniqueOrThrow({ where: { id: tt.id } })).toMatchObject({ quantitySold: 2, quantityReserved: 0 });
  });
});
