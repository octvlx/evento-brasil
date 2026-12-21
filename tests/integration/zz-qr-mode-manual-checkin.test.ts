// Modo do QR por evento (PDF com QR fixo) e entrada sem QR na portaria: permissões,
// busca restrita ao evento, motivo e documento obrigatórios, e a mesma trava atômica
// da leitura do QR (QR e entrada manual simultâneos → uma só entrada).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assignStaffToEvent } from "@/server/services/organizers";
import {
  checkInTicket,
  checkinOfflinePackage,
  exportCheckinHistory,
  manualCheckIn,
  maskEmail,
  parseCheckinHistoryFilters,
  searchManualCheckin,
} from "@/server/services/checkin";
import { createEvent, updateEvent } from "@/server/services/events";
import { loadPdfTickets } from "@/server/services/notifications";
import { renderTicketsPdf } from "@/server/tickets/pdf";
import { qrPayload } from "@/server/services/tickets";
import { checkinHistoryToCsv } from "@/server/services/reports";
import { buyAndPay, db, gateQr, makeCategory, makeCity, makeEvent, makeOrg, makeVerifiedUser as makeUser, resetDb } from "../support/fixtures";

beforeEach(resetDb);
afterEach(() => {
  delete process.env.QR_STATIC_ACCEPTED;
});

const DAY = 86_400_000;

async function setup(opts: { qrMode?: "STATIC" | "DYNAMIC"; manualCheckinByStaff?: boolean } = {}) {
  const owner = await makeUser();
  const staff = await makeUser();
  const org = await makeOrg(owner, { extraMembers: [{ userId: staff.id, role: "CHECKIN_STAFF" }] });
  const event = await makeEvent(org, { startsInDays: 5 });
  await db.event.update({ where: { id: event.id }, data: { qrMode: opts.qrMode ?? "DYNAMIC", manualCheckinByStaff: opts.manualCheckinByStaff ?? false } });
  await assignStaffToEvent(db, owner, event.id, staff.id, true);
  const buyer = await makeUser();
  const { order } = await buyAndPay(buyer, event.id, [{ ticketTypeId: event.ticketTypes[0].id, quantity: 2 }]);
  await db.issuedTicket.updateMany({ where: { orderId: order.id }, data: { holderName: "Mariana Teixeira", holderEmail: "mariana.teixeira@example.com" } });
  const tickets = await db.issuedTicket.findMany({ where: { orderId: order.id }, orderBy: { sequence: "asc" } });
  return { owner, staff, org, event, order, tickets };
}

function localInput(d: Date) {
  return new Date(d.getTime() - 3 * 3_600_000).toISOString().slice(0, 16);
}

async function eventInput(extra: Record<string, unknown> = {}) {
  const [city, category] = await Promise.all([makeCity(), makeCategory()]);
  const startsAt = new Date(Date.now() + 30 * DAY);
  return {
    title: "Show com QR escolhido",
    description: "Descrição de teste com mais de vinte caracteres.",
    categoryId: category.id,
    locationType: "VENUE" as const,
    newVenue: { name: "Casa de Shows", addressLine: "Rua A, 10", district: "Centro", cityId: city.id, postalCode: "01001-000" },
    timezone: "America/Sao_Paulo" as const,
    startsAtLocal: localInput(startsAt),
    endsAtLocal: localInput(new Date(startsAt.getTime() + 4 * 3_600_000)),
    salesStartLocal: localInput(new Date(Date.now() - DAY)),
    salesEndLocal: localInput(startsAt),
    ageRestriction: 0,
    capacity: 100,
    refundPolicy: "Reembolso conforme os prazos abaixo.",
    ...extra,
  };
}

describe("modo do QR por evento", () => {
  it("evento novo nasce no QR dinâmico; o organizador escolhe o PDF com QR fixo (auditado)", async () => {
    const owner = await makeUser();
    const org = await makeOrg(owner);
    const plain = await createEvent(db, owner, org.id, await eventInput());
    expect(plain).toMatchObject({ qrMode: "DYNAMIC", manualCheckinByStaff: false });
    const fixed = await createEvent(db, owner, org.id, await eventInput({ qrMode: "STATIC", manualCheckinByStaff: true }));
    expect(fixed).toMatchObject({ qrMode: "STATIC", manualCheckinByStaff: true });
    const log = await db.auditLog.findFirstOrThrow({ where: { entityId: fixed.id, action: "event.created" } });
    expect(log.metadata).toMatchObject({ entryPolicy: { qrMode: "STATIC", manualCheckinByStaff: true } });
    await expect(createEvent(db, owner, org.id, await eventInput({ qrMode: "PRINT" }))).rejects.toThrow();
  });

  it("edição sem os campos mantém o modo; com vendas passa para o PDF, mas não volta", async () => {
    const owner = await makeUser();
    const org = await makeOrg(owner);
    const input = await eventInput();
    const event = await createEvent(db, owner, org.id, input);
    await db.event.update({ where: { id: event.id }, data: { status: "PUBLISHED" } });
    await db.ticketType.create({ data: { eventId: event.id, name: "Pista", priceCents: 5000, quantityTotal: 10, quantitySold: 1, salesStartAt: new Date(Date.now() - DAY), salesEndAt: new Date(Date.now() + 10 * DAY) } });
    expect((await updateEvent(db, owner, event.id, { ...input, qrMode: "STATIC" })).qrMode).toBe("STATIC");
    expect((await updateEvent(db, owner, event.id, input)).qrMode).toBe("STATIC");
    await expect(updateEvent(db, owner, event.id, { ...input, qrMode: "DYNAMIC" })).rejects.toMatchObject({ code: "VALIDATION", message: expect.stringMatching(/não pode voltar/) });
    const log = await db.auditLog.findFirstOrThrow({ where: { entityId: event.id, action: "event.updated" }, orderBy: { createdAt: "asc" } });
    expect(log.metadata).toMatchObject({ entryPolicy: { before: { qrMode: "DYNAMIC" }, after: { qrMode: "STATIC" } } });
  });

  it("QR fixo entra só no evento em modo fixo, uma única vez; no dinâmico é recusado", async () => {
    const fixed = await setup({ qrMode: "STATIC" });
    expect((await checkInTicket(db, fixed.staff, fixed.event.id, qrPayload(fixed.tickets[0]))).result).toBe("ADMITTED");
    expect((await checkInTicket(db, fixed.staff, fixed.event.id, qrPayload(fixed.tickets[0]))).result).toBe("DUPLICATE");
    // O QR dinâmico do celular continua valendo no evento de QR fixo.
    expect((await checkInTicket(db, fixed.staff, fixed.event.id, gateQr(fixed.tickets[1]))).result).toBe("ADMITTED");

    const dyn = await setup();
    const refused = await checkInTicket(db, dyn.staff, dyn.event.id, qrPayload(dyn.tickets[0]));
    expect(refused).toMatchObject({ result: "INVALID", message: expect.stringMatching(/QR FIXO/) });
  });

  it("lista offline diz se o QR fixo vale, por evento", async () => {
    const fixed = await setup({ qrMode: "STATIC" });
    const dyn = await setup();
    expect((await checkinOfflinePackage(db, fixed.staff, fixed.event.id)).staticAccepted).toBe(true);
    expect((await checkinOfflinePackage(db, dyn.staff, dyn.event.id)).staticAccepted).toBe(false);
  });

  it("o PDF do evento de QR fixo leva o QR; o do dinâmico é só comprovante", async () => {
    const fixed = await setup({ qrMode: "STATIC" });
    const dyn = await setup();
    const [f] = await loadPdfTickets(db, { code: fixed.tickets[0].code });
    const [d] = await loadPdfTickets(db, { code: dyn.tickets[0].code });
    expect(f.staticQr).toBe(true);
    expect(d.staticQr).toBe(false);
    const withQr = Buffer.from(await renderTicketsPdf([f]));
    const without = Buffer.from(await renderTicketsPdf([d]));
    // Imagem embutida (o QR) só no PDF do modo fixo.
    expect(withQr.includes(Buffer.from("/Subtype /Image"))).toBe(true);
    expect(without.includes(Buffer.from("/Subtype /Image"))).toBe(false);
  });
});

describe("entrada sem QR", () => {
  it("equipe de portaria só usa se o organizador liberou; dono e gerentes sempre", async () => {
    const off = await setup();
    await expect(searchManualCheckin(db, off.staff, off.event.id, "Mariana")).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(manualCheckIn(db, off.staff, off.event.id, { code: off.tickets[0].code, reason: "NO_BATTERY", documentChecked: true })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await searchManualCheckin(db, off.owner, off.event.id, "Mariana")).toHaveLength(2);

    const on = await setup({ manualCheckinByStaff: true });
    expect(await searchManualCheckin(db, on.staff, on.event.id, "mariana")).toHaveLength(2);
    // Quem não é da organização, nem com a opção ligada.
    await expect(searchManualCheckin(db, await makeUser(), on.event.id, "Mariana")).rejects.toThrow();
  });

  it("busca fica no evento, pede 3 letras e mostra o e-mail parcialmente oculto", async () => {
    const a = await setup({ manualCheckinByStaff: true });
    const b = await setup({ manualCheckinByStaff: true });
    const found = await searchManualCheckin(db, a.staff, a.event.id, "teixeira");
    expect(found.map((m) => m.code).sort()).toEqual(a.tickets.map((t) => t.code).sort());
    expect(found.every((m) => !b.tickets.some((t) => t.code === m.code))).toBe(true);
    expect(found[0].emailHint).toBe("ma•••@example.com");
    expect(JSON.stringify(found)).not.toContain("mariana.teixeira@");
    expect(await searchManualCheckin(db, a.staff, a.event.id, b.tickets[0].code)).toEqual([]);
    expect((await searchManualCheckin(db, a.staff, a.event.id, a.tickets[0].code.toLowerCase())).map((m) => m.code)).toEqual([a.tickets[0].code]);
    await expect(searchManualCheckin(db, a.staff, a.event.id, "ma")).rejects.toMatchObject({ code: "VALIDATION" });
    // Curinga no meio do texto é literal: "ana%eira" não acha "Mariana Teixeira"; "_" de e-mail acha.
    expect(await searchManualCheckin(db, a.staff, a.event.id, "ana%eira")).toEqual([]);
    expect(await searchManualCheckin(db, a.staff, a.event.id, "mar_ana")).toEqual([]);
    await db.issuedTicket.update({ where: { id: a.tickets[0].id }, data: { holderEmail: "joao_silva@example.com" } });
    expect((await searchManualCheckin(db, a.staff, a.event.id, "joao_silva")).map((m) => m.code)).toEqual([a.tickets[0].code]);
    for (const wildcard of ["%%%", "___", "% _"]) await expect(searchManualCheckin(db, a.staff, a.event.id, wildcard)).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("exige documento e motivo; libera uma vez, registra método, motivo e auditoria", async () => {
    const { staff, event, tickets } = await setup({ manualCheckinByStaff: true });
    await expect(manualCheckIn(db, staff, event.id, { code: tickets[0].code, reason: "NO_BATTERY", documentChecked: false })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(manualCheckIn(db, staff, event.id, { code: tickets[0].code, reason: "QUALQUER", documentChecked: true })).rejects.toMatchObject({ code: "VALIDATION" });
    expect(await db.ticketCheckin.count({ where: { eventId: event.id } })).toBe(0);

    const r = await manualCheckIn(db, staff, event.id, { code: tickets[0].code, reason: "NO_BATTERY", documentChecked: true });
    expect(r).toMatchObject({ result: "ADMITTED", message: "Entrada liberada sem QR", ticket: { code: tickets[0].code, holderName: "Mariana Teixeira" } });
    expect((await manualCheckIn(db, staff, event.id, { code: tickets[0].code, reason: "NO_BATTERY", documentChecked: true })).result).toBe("DUPLICATE");
    // O QR do mesmo ingresso, depois, também é duplicado.
    expect((await checkInTicket(db, staff, event.id, gateQr(tickets[0]))).result).toBe("DUPLICATE");

    const rows = await db.ticketCheckin.findMany({ where: { ticketId: tickets[0].id, method: "MANUAL" }, orderBy: { scannedAt: "asc" } });
    expect(rows.map((x) => [x.result, x.manualReason, x.scannedById])).toEqual([
      ["ADMITTED", "NO_BATTERY", staff.id],
      ["DUPLICATE", "NO_BATTERY", staff.id],
    ]);
    expect(await db.auditLog.count({ where: { action: "checkin.manual_admitted", entityId: tickets[0].id } })).toBe(1);
  });

  it("ingresso de outro evento não é encontrado; cancelado não entra", async () => {
    const a = await setup({ manualCheckinByStaff: true });
    const b = await setup();
    const other = await manualCheckIn(db, a.staff, a.event.id, { code: b.tickets[0].code, reason: "OTHER", documentChecked: true });
    expect(other).toMatchObject({ result: "INVALID", message: "Ingresso não encontrado neste evento" });
    expect((await db.issuedTicket.findUniqueOrThrow({ where: { id: b.tickets[0].id } })).status).toBe("VALID");

    await db.issuedTicket.update({ where: { id: a.tickets[1].id }, data: { status: "REVOKED" } });
    expect((await manualCheckIn(db, a.staff, a.event.id, { code: a.tickets[1].code, reason: "OTHER", documentChecked: true })).result).toBe("REVOKED");
  });

  it("QR e entrada sem QR ao mesmo tempo: só uma entrada", async () => {
    const { owner, staff, event, tickets } = await setup({ manualCheckinByStaff: true });
    const results = await Promise.all([
      checkInTicket(db, staff, event.id, gateQr(tickets[0])),
      manualCheckIn(db, owner, event.id, { code: tickets[0].code, reason: "APP_PROBLEM", documentChecked: true }),
      checkInTicket(db, staff, event.id, gateQr(tickets[0])),
      manualCheckIn(db, owner, event.id, { code: tickets[0].code, reason: "APP_PROBLEM", documentChecked: true }),
    ]);
    expect(results.filter((r) => r.result === "ADMITTED")).toHaveLength(1);
    expect(await db.ticketCheckin.count({ where: { ticketId: tickets[0].id, result: "ADMITTED" } })).toBe(1);
  });

  it("o banco exige motivo na entrada sem QR, e só nela", async () => {
    const { owner, event, tickets } = await setup();
    const base = { eventId: event.id, ticketId: tickets[0].id, scannedById: owner.id, result: "ADMITTED" as const };
    await expect(db.ticketCheckin.create({ data: { ...base, method: "MANUAL" } })).rejects.toThrow();
    await expect(db.ticketCheckin.create({ data: { ...base, method: "QR", manualReason: "OTHER" } })).rejects.toThrow();
  });

  it("histórico filtra entrada sem QR e o CSV mostra método e motivo", async () => {
    const { owner, event, tickets } = await setup();
    await manualCheckIn(db, owner, event.id, { code: tickets[0].code, reason: "NO_PHONE", documentChecked: true });
    await checkInTicket(db, owner, event.id, gateQr(tickets[1]));
    const filters = parseCheckinHistoryFilters({ origem: "manual" });
    expect(filters.manual).toBe(true);
    const exp = await exportCheckinHistory(db, owner, event.id, filters);
    expect(exp.items).toHaveLength(1);
    const csv = checkinHistoryToCsv(exp.items, exp.timezone, exp.truncated).replace(/^\uFEFF/, "").split("\r\n");
    expect(csv[0]).toContain('"Entrada","Motivo (sem QR)"');
    expect(csv[1]).toMatch(/"Sem QR","Sem celular"$/);
  });

  it("maskEmail", () => {
    expect(maskEmail("maria.silva@gmail.com")).toBe("ma•••@gmail.com");
    expect(maskEmail("a@b.com")).toBe("a•••@b.com");
    expect(maskEmail(null)).toBeNull();
  });
});
