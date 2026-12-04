// Lista de pedidos do organizador (painel e "Vendas e repasses"): filtros, paginação,
// escopo pela organização ativa e permissão do papel.
import { beforeEach, describe, expect, it } from "vitest";
import { listOrganizerOrders } from "@/server/services/reports";
import { parseSalesPeriod } from "@/features/reports/period";
import { buy, buyAndPay, db, makeEvent, makeOrg, makeUser, resetDb } from "../support/fixtures";

beforeEach(resetDb);

const ALL = { period: parseSalesPeriod({}) };

async function scenario() {
  const owner = await makeUser();
  const org = await makeOrg(owner);
  const other = await makeOrg(await makeUser());
  const show = await makeEvent(org, { tickets: [{ priceCents: 10000, quantityTotal: 50 }] });
  const free = await makeEvent(org, { tickets: [{ priceCents: 0, quantityTotal: 50 }] });
  const foreign = await makeEvent(other);
  const item = (e: { ticketTypes: { id: string }[] }) => [{ ticketTypeId: e.ticketTypes[0].id, quantity: 1 }];

  const paid = (await buyAndPay(await makeUser(), show.id, item(show))).order;
  const refunded = (await buyAndPay(await makeUser(), show.id, item(show))).order;
  await db.order.update({ where: { id: refunded.id }, data: { status: "REFUNDED" } });
  const pending = await buy(await makeUser(), show.id, item(show));
  const cancelled = await buy(await makeUser(), show.id, item(show));
  await db.order.update({ where: { id: cancelled.id }, data: { status: "CANCELLED" } });
  const gratis = await buy(await makeUser(), free.id, item(free));
  const foreignOrder = (await buyAndPay(await makeUser(), foreign.id, item(foreign))).order;
  await db.order.update({ where: { id: paid.id }, data: { buyerName: "Maria Aparecida" } });
  await db.order.update({ where: { id: foreignOrder.id }, data: { buyerName: "Maria de Outra Org" } });
  return { owner, org, other, show, free, foreign, paid, refunded, pending, cancelled, gratis, foreignOrder };
}

const ids = (r: { rows: { id: string }[] }) => r.rows.map((o) => o.id).sort();

describe("lista de pedidos do organizador", () => {
  it("filtra por status, forma de pagamento, evento e busca, só na organização ativa", async () => {
    const s = await scenario();
    const list = (f: Partial<Parameters<typeof listOrganizerOrders>[3]> = {}) => listOrganizerOrders(db, s.owner, s.org.id, { ...ALL, ...f });

    // Padrão: vendidos (pagos e reembolsados), como antes; nunca o pedido da outra organização.
    expect(ids(await list())).toEqual([s.paid.id, s.refunded.id, s.gratis.id].sort());
    expect(ids(await list({ status: "todos" }))).toEqual([s.paid.id, s.refunded.id, s.pending.id, s.cancelled.id, s.gratis.id].sort());
    expect(ids(await list({ status: "pago" }))).toEqual([s.paid.id, s.gratis.id].sort());
    expect(ids(await list({ status: "pendente" }))).toEqual([s.pending.id]);
    expect(ids(await list({ status: "reembolsado" }))).toEqual([s.refunded.id]);
    expect(ids(await list({ status: "cancelado" }))).toEqual([s.cancelled.id]);

    expect(ids(await list({ method: "pix" }))).toEqual([s.paid.id, s.refunded.id].sort());
    expect(ids(await list({ method: "gratuito" }))).toEqual([s.gratis.id]);
    expect(ids(await list({ method: "cartao" }))).toEqual([]);

    expect(ids(await list({ eventId: s.free.id }))).toEqual([s.gratis.id]);
    // Busca por nome (parte, sem maiúsculas) e por código; a outra organização não aparece.
    expect(ids(await list({ q: "maria" }))).toEqual([s.paid.id]);
    expect(ids(await list({ q: s.refunded.publicCode.toLowerCase() }))).toEqual([s.refunded.id]);
    expect(ids(await list({ q: s.foreignOrder.publicCode, status: "todos" }))).toEqual([]);

    const row = (await list({ q: "maria" })).rows[0];
    expect(row).toMatchObject({ buyerName: "Maria Aparecida", methods: ["PIX"], event: { title: s.show.title } });
  });

  it("filtra pelo período (data do pagamento ou, sem ela, do pedido)", async () => {
    const s = await scenario();
    const old = new Date("2025-01-10T15:00:00Z");
    await db.order.update({ where: { id: s.paid.id }, data: { paidAt: old, createdAt: old } });
    await db.order.update({ where: { id: s.pending.id }, data: { createdAt: old } });
    const jan = parseSalesPeriod({ de: "2025-01-01", ate: "2025-01-31" });
    const r = await listOrganizerOrders(db, s.owner, s.org.id, { period: jan, status: "todos" });
    expect(ids(r)).toEqual([s.paid.id, s.pending.id].sort());
  });

  it("pagina com total e página ajustada ao intervalo", async () => {
    const s = await scenario();
    const p1 = await listOrganizerOrders(db, s.owner, s.org.id, { ...ALL, status: "todos", pageSize: 2 });
    expect(p1).toMatchObject({ total: 5, page: 1, pageCount: 3 });
    expect(p1.rows).toHaveLength(2);
    const p3 = await listOrganizerOrders(db, s.owner, s.org.id, { ...ALL, status: "todos", pageSize: 2, page: 99 });
    expect(p3).toMatchObject({ page: 3 });
    expect(p3.rows).toHaveLength(1);
    const seen = new Set<string>();
    for (const page of [1, 2, 3]) for (const o of (await listOrganizerOrders(db, s.owner, s.org.id, { ...ALL, status: "todos", pageSize: 2, page })).rows) seen.add(o.id);
    expect(seen.size).toBe(5);
  });

  it("recusa evento de outra organização, quem não é membro e quem não tem finance:read", async () => {
    const s = await scenario();
    await expect(listOrganizerOrders(db, s.owner, s.org.id, { ...ALL, eventId: s.foreign.id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(listOrganizerOrders(db, s.owner, s.other.id, ALL)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const manager = await makeUser();
    await db.organizationMember.create({ data: { organizationId: s.org.id, userId: manager.id, role: "EVENT_MANAGER" } });
    await expect(listOrganizerOrders(db, manager, s.org.id, ALL)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const finance = await makeUser();
    await db.organizationMember.create({ data: { organizationId: s.org.id, userId: finance.id, role: "FINANCE" } });
    expect((await listOrganizerOrders(db, finance, s.org.id, ALL)).total).toBe(3);
  });
});
