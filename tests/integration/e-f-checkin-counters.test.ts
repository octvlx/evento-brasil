// Contadores da portaria fora da leitura (M5 da auditoria de desempenho): a leitura do
// leitor não reconta o evento; os números vêm de checkinCounters, com a mesma permissão.
import { beforeEach, describe, expect, it } from "vitest";
import { checkInTicket, checkinCounters } from "@/server/services/checkin";
import { buyAndPay, db, gateQr, makeEvent, makeOrg, makeUser, resetDb } from "../support/fixtures";

beforeEach(resetDb);

async function setup() {
  const owner = await makeUser();
  const staff = await makeUser();
  const outsider = await makeUser();
  const org = await makeOrg(owner, { extraMembers: [{ userId: staff.id, role: "CHECKIN_STAFF" }] });
  const event = await makeEvent(org);
  await db.eventStaffAssignment.create({ data: { eventId: event.id, userId: staff.id, assignedById: owner.id } });
  const { order } = await buyAndPay(await makeUser(), event.id, [{ ticketTypeId: event.ticketTypes[0].id, quantity: 3 }]);
  const tickets = await db.issuedTicket.findMany({ where: { orderId: order.id }, orderBy: { sequence: "asc" } });
  return { owner, staff, outsider, event, tickets };
}

describe("check-in: contadores à parte", () => {
  it("leitura sem contadores; checkinCounters traz entradas e total", async () => {
    const { staff, event, tickets } = await setup();
    expect(await checkinCounters(db, staff, event.id)).toEqual({ admitted: 0, total: 3 });

    const r = await checkInTicket(db, staff, event.id, gateQr(tickets[0]), new Date(), { skipCounters: true });
    expect(r.result).toBe("ADMITTED");
    expect(r).not.toHaveProperty("counters");
    // QR dinâmico buscado uma vez só: o ingresso continua vindo completo na resposta.
    expect(r.ticket).toMatchObject({ code: tickets[0].code, ticketTypeName: expect.any(String), checkedInAt: expect.any(Date) });

    const dup = await checkInTicket(db, staff, event.id, gateQr(tickets[0]), new Date(), { skipCounters: true });
    expect(dup.result).toBe("DUPLICATE");
    expect(await checkinCounters(db, staff, event.id)).toEqual({ admitted: 1, total: 3 });
  });

  it("quem não é da portaria do evento não vê os contadores", async () => {
    const { outsider, event } = await setup();
    await expect(checkinCounters(db, outsider, event.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
