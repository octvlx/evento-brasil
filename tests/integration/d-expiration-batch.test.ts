// Fluxo D (lote): a compra libera de uma vez todos os pedidos vencidos do evento e o
// pendente anterior do comprador, com contadores, cupom, reservas e auditoria da meia
// iguais aos da liberação pedido a pedido.
import { beforeEach, describe, expect, it } from "vitest";
import { createOrder, expireStaleOrders } from "@/server/services/orders";
import { checkFinancialInvariants } from "@/server/services/reconciliation";
import { db, makeEvent, makeOrg, makeUser, orderInput, resetDb, ticketType } from "../support/fixtures";

beforeEach(resetDb);

const later = (min: number) => new Date(Date.now() + min * 60_000);

async function scenario() {
  const owner = await makeUser();
  const org = await makeOrg(owner);
  const event = await makeEvent(org, {
    capacity: 300,
    halfPriceQuotaBps: 4000,
    tickets: [
      { name: "Inteira", priceCents: 10000, quantityTotal: 200 },
      { name: "Meia", kind: "HALF_PRICE", priceCents: 5000, quantityTotal: 100 },
    ],
  });
  const coupon = await db.coupon.create({ data: { organizationId: org.id, code: "PROMO10", discountType: "PERCENT", percentBps: 1000, maxUses: 3, createdById: owner.id } });
  const [full, half] = event.ticketTypes;
  const order = (user: { id: string; platformRole: "USER" | "ADMIN"; status: "ACTIVE" | "SUSPENDED" }, items: { ticketTypeId: string; quantity: number }[], now: Date, extra: Record<string, unknown> = {}) =>
    createOrder(db, user, orderInput(event.id, items, extra), { providerIsSimulated: true, now });
  return { event, coupon, full, half, order };
}

describe("D — liberação em lote", () => {
  it("compra libera todos os vencidos e o pendente anterior do comprador, com cupom e meia", async () => {
    const { coupon, full, half, order } = await scenario();
    const t0 = new Date();
    const [a, b, c, d] = await Promise.all([makeUser(), makeUser(), makeUser(), makeUser()]);
    const oa = await order(a, [{ ticketTypeId: full.id, quantity: 2 }], t0, { couponCode: "PROMO10" });
    const ob = await order(b, [{ ticketTypeId: full.id, quantity: 1 }, { ticketTypeId: half.id, quantity: 1 }], t0, { halfPriceDeclaration: true });
    const oc = await order(c, [{ ticketTypeId: full.id, quantity: 3 }], t0, { couponCode: "PROMO10" });
    // Pendente de D ainda dentro do prazo quando D compra de novo (vence em later(25)).
    const od1 = await order(d, [{ ticketTypeId: half.id, quantity: 2 }], later(10), { halfPriceDeclaration: true });
    expect(await ticketType(full.id)).toMatchObject({ quantityReserved: 6 });
    expect(await ticketType(half.id)).toMatchObject({ quantityReserved: 3 });
    expect((await db.coupon.findUniqueOrThrow({ where: { id: coupon.id } })).timesReserved).toBe(2);

    const od2 = await order(d, [{ ticketTypeId: full.id, quantity: 1 }], later(16), { couponCode: "PROMO10" });

    const status = async (id: string) => (await db.order.findUniqueOrThrow({ where: { id } })).status;
    expect(await Promise.all([oa, ob, oc].map((o) => status(o.id)))).toEqual(["EXPIRED", "EXPIRED", "EXPIRED"]);
    expect(await status(od1.id)).toBe("CANCELLED");
    expect(od2).toMatchObject({ status: "PENDING_PAYMENT", couponId: coupon.id });
    expect("items" in od2).toBe(false);
    // Só o pedido novo segura estoque e uso de cupom.
    expect(await ticketType(full.id)).toMatchObject({ quantityReserved: 1, quantitySold: 0 });
    expect(await ticketType(half.id)).toMatchObject({ quantityReserved: 0, quantitySold: 0 });
    expect((await db.coupon.findUniqueOrThrow({ where: { id: coupon.id } })).timesReserved).toBe(1);
    const reservations = await db.ticketInventoryReservation.findMany({ where: { orderId: { in: [oa.id, ob.id, oc.id, od1.id] } } });
    expect(reservations.every((r) => r.status === "RELEASED")).toBe(true);
    expect(reservations.filter((r) => r.orderId === od1.id).map((r) => r.releaseReason)).toEqual(["replaced_by_new_order"]);
    expect(new Set(reservations.filter((r) => r.orderId !== od1.id).map((r) => r.releaseReason))).toEqual(new Set(["reservation_expired"]));
    // Uma auditoria de meia devolvida por pedido com meia (B venceu, D foi substituído).
    const audits = await db.auditLog.findMany({ where: { action: "half_price.reservation_released" }, orderBy: { createdAt: "asc" } });
    expect(audits.map((x) => [x.entityId, (x.metadata as { halfQuantity: number }).halfQuantity, (x.metadata as { reason: string }).reason]).sort()).toEqual(
      [
        [ob.id, 1, "reservation_expired"],
        [od1.id, 2, "replaced_by_new_order"],
      ].sort(),
    );
    expect(await checkFinancialInvariants(db)).toEqual([]);
  });

  it("job de expiração libera o lote do evento e é idempotente", async () => {
    const { full, half, order } = await scenario();
    const t0 = new Date();
    for (let i = 0; i < 5; i++) await order(await makeUser(), [{ ticketTypeId: full.id, quantity: 2 }, { ticketTypeId: half.id, quantity: 1 }], t0, { halfPriceDeclaration: true });
    expect(await expireStaleOrders(db, later(16))).toBe(5);
    expect(await expireStaleOrders(db, later(16))).toBe(0);
    expect(await ticketType(full.id)).toMatchObject({ quantityReserved: 0 });
    expect(await ticketType(half.id)).toMatchObject({ quantityReserved: 0 });
    expect(await db.auditLog.count({ where: { action: "half_price.reservation_released" } })).toBe(5);
    expect(await checkFinancialInvariants(db)).toEqual([]);
  });
});
