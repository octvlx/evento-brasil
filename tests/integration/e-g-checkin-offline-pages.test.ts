// Check-in offline em páginas (A5 da auditoria de desempenho): a lista de um evento grande
// passava do limite de resposta das Functions (4,5 MB) a partir de ~13 mil ingressos. A
// primeira página traz o cabeçalho e registra o download; as seguintes, só ingressos, com
// as mesmas permissões e a mesma janela da portaria.
import { beforeEach, describe, expect, it } from "vitest";
import { cancelEvent } from "@/server/services/cancellation";
import { checkinOfflinePackage, checkinOfflinePackagePage, OFFLINE_PAGE_SIZE, type OfflineTicket } from "@/server/services/checkin";
import { adapter, buyAndPay, db, makeEvent, makeOrg, makeUser, resetDb } from "../support/fixtures";

beforeEach(resetDb);

async function setup() {
  const owner = await makeUser();
  const staff = await makeUser();
  const outsider = await makeUser();
  const org = await makeOrg(owner, { extraMembers: [{ userId: staff.id, role: "CHECKIN_STAFF" }] });
  const event = await makeEvent(org);
  await db.eventStaffAssignment.create({ data: { eventId: event.id, userId: staff.id, assignedById: owner.id } });
  for (let i = 0; i < 3; i++) await buyAndPay(await makeUser(), event.id, [{ ticketTypeId: event.ticketTypes[0].id, quantity: 2 }]);
  // Ingresso de outro evento não entra na lista.
  const other = await makeEvent(org);
  await buyAndPay(await makeUser(), other.id, [{ ticketTypeId: other.ticketTypes[0].id, quantity: 1 }]);
  return { owner, staff, outsider, event };
}

describe("check-in offline: lista em páginas", () => {
  it("as páginas juntas trazem cada ingresso do evento uma vez, igual à lista numa página só", async () => {
    const { staff, event } = await setup();
    const whole = await checkinOfflinePackage(db, staff, event.id);
    expect(whole.nextCursor).toBeNull();
    expect(whole.tickets).toHaveLength(6);

    const first = await checkinOfflinePackage(db, staff, event.id, new Date(), 4);
    expect(first.tickets).toHaveLength(4);
    expect(first.nextCursor).toEqual(expect.any(String));
    const tickets: OfflineTicket[] = [...first.tickets];
    const pages: number[] = [];
    for (let cursor = first.nextCursor; cursor; ) {
      const page = await checkinOfflinePackagePage(db, staff, event.id, cursor, new Date(), 4);
      pages.push(page.tickets.length);
      tickets.push(...page.tickets);
      cursor = page.nextCursor;
    }
    expect(pages).toEqual([2]);
    const byCode = (list: OfflineTicket[]) => [...list].sort((a, b) => a.code.localeCompare(b.code));
    expect(byCode(tickets)).toEqual(byCode(whole.tickets));
    // Página exata: sem página vazia no fim.
    expect((await checkinOfflinePackage(db, staff, event.id, new Date(), 6)).nextCursor).toBeNull();
    expect(OFFLINE_PAGE_SIZE).toBe(2000);
  });

  it("só a primeira página registra o download, com o total de ingressos", async () => {
    const { staff, event } = await setup();
    const first = await checkinOfflinePackage(db, staff, event.id, new Date(), 2);
    await checkinOfflinePackagePage(db, staff, event.id, first.nextCursor);
    const audits = await db.auditLog.findMany({ where: { action: "checkin.offline_package_downloaded", entityId: event.id } });
    expect(audits).toHaveLength(1);
    expect(audits[0].metadata).toMatchObject({ tickets: 6 });
  });

  it("páginas seguintes: mesmas permissões, mesma janela e cursor validado", async () => {
    const { owner, staff, outsider, event } = await setup();
    const first = await checkinOfflinePackage(db, staff, event.id, new Date(), 2);
    await expect(checkinOfflinePackagePage(db, outsider, event.id, first.nextCursor)).rejects.toMatchObject({ code: "FORBIDDEN" });
    for (const bad of [null, "", 42, "x".repeat(65)]) {
      await expect(checkinOfflinePackagePage(db, staff, event.id, bad)).rejects.toMatchObject({ code: "VALIDATION" });
    }
    await cancelEvent(db, adapter, owner, event.id, "Chuva");
    await expect(checkinOfflinePackagePage(db, staff, event.id, first.nextCursor)).rejects.toMatchObject({ code: "INVALID_STATE" });
  });
});
