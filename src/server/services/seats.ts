// Mapa de assentos (lugar marcado) por tipo de ingresso, em grade: fileiras (A, B, C…)
// com faixas de assentos numerados ("A, do 11 ao 20"). Um assento físico (fileira +
// número) pertence a um só tipo de ingresso do evento: o serviço recusa o conflito sob a
// trava do evento. O estoque do tipo continua nos contadores de TicketType
// (quantityTotal = assentos não bloqueados); o assento é a restrição a mais: cada
// unidade reservada ou vendida ocupa um assento (Seat.orderItemId + sequence), sempre
// sob a trava do evento, como a reserva de estoque. Ver createOrder/releaseOrderTx.
import "server-only";
import { z } from "zod";
import type { Db } from "../db";
import { audit } from "../audit";
import { assertEventPermission, type Actor } from "../auth/permissions";
import { AppError, invalidState, notFound } from "../errors";
import { effectiveEventStatus } from "@/lib/event-lifecycle";
import { computeHalfPriceState } from "@/features/half-price/quota";
import { halfPriceSnapshot, loadHalfPriceStateTx } from "./half-price";
import { EDITABLE, assertNotSuspended, guardStockChange } from "./events";
import { reachableEventWhere } from "./catalog";
import { MAX_RANGES_PER_ROW, MAX_SEAT_NUMBER, MAX_SEATS_PER_TYPE, describeSeats, planSeatRows } from "@/features/seats/seat-ranges";

export { MAX_SEATS_PER_ROW, MAX_SEATS_PER_TYPE, seatLabel } from "@/features/seats/seat-ranges";

const rangeSchema = z.object({
  from: z.number({ error: "Informe o primeiro assento da faixa." }).int("Use números inteiros nas faixas.").min(1, "Os assentos começam no 1.").max(MAX_SEAT_NUMBER, `O maior número de assento aceito é ${MAX_SEAT_NUMBER}.`),
  to: z.number({ error: "Informe o último assento da faixa." }).int("Use números inteiros nas faixas.").min(1, "Os assentos começam no 1.").max(MAX_SEAT_NUMBER, `O maior número de assento aceito é ${MAX_SEAT_NUMBER}.`),
});

export const seatGridSchema = z.object({
  /** Fileiras com uma ou mais faixas "do assento X ao Y" (ex.: A, do 11 ao 20). */
  rows: z
    .array(
      z.object({
        row: z.string().trim().toUpperCase(),
        ranges: z.array(rangeSchema).max(MAX_RANGES_PER_ROW),
      }),
    )
    .min(1, "Inclua ao menos uma fileira.")
    .max(200),
  /** Rótulos dos assentos bloqueados (ex.: "A1"): sem venda (corredor, câmera, cortesia). */
  blocked: z.array(z.string().trim().toUpperCase().max(8)).max(MAX_SEATS_PER_TYPE).default([]),
  /**
   * Confirmação explícita de que a quantidade do tipo passa a ser o número de assentos à
   * venda. Obrigatória (e igual a esse número) sempre que o mapa muda a quantidade.
   */
  confirmQuantityTotal: z.number().int().min(0).optional(),
});
export type SeatGridInput = z.input<typeof seatGridSchema>;

type Desired = { row: string; number: number; label: string; blocked: boolean };

/** Grade validada → lista de assentos. Faixa inválida, sobreposta, total alto demais ou bloqueio inexistente são recusados. */
export function expandSeatGrid(raw: SeatGridInput): Desired[] {
  const parsed = seatGridSchema.safeParse(raw);
  if (!parsed.success) throw new AppError("VALIDATION", parsed.error.issues[0]?.message ?? "Grade de assentos inválida.");
  const { rows, blocked } = parsed.data;
  const plan = planSeatRows(rows);
  if (!plan.ok) throw new AppError("VALIDATION", plan.error);
  const seats: Desired[] = plan.seats.map((s) => ({ ...s, blocked: false }));
  const byLabel = new Map(seats.map((s) => [s.label, s]));
  for (const label of new Set(blocked)) {
    const seat = byLabel.get(label);
    if (!seat) throw new AppError("VALIDATION", `Assento bloqueado ${label} não existe na grade.`);
    seat.blocked = true;
  }
  if (!seats.some((s) => !s.blocked)) throw new AppError("VALIDATION", "Deixe ao menos um assento à venda.");
  return seats;
}

const seatKey = (row: string, number: number) => `${row}\u0000${number}`;

/**
 * Define (ou redefine) a grade de assentos do tipo e liga o lugar marcado.
 * - Tipo sem pedidos: a grade é livre.
 * - Com pedidos: só se o tipo já era de lugar marcado; assentos ocupados (reservados ou
 *   vendidos) não podem sumir nem ser bloqueados.
 * - Nenhum assento (fileira + número) pode já existir em outro tipo do mesmo evento.
 * O estoque (quantityTotal) passa a ser o número de assentos à venda, sem ficar abaixo de
 * vendidos + reservados e sem invadir a cota legal de meia-entrada (L7c). Se isso muda a
 * quantidade do tipo, a chamada precisa confirmar o novo valor (`confirmQuantityTotal`).
 */
export async function setSeatGrid(db: Db, actor: Actor, ticketTypeId: string, raw: SeatGridInput) {
  const desired = expandSeatGrid(raw);
  const confirmQuantityTotal = raw.confirmQuantityTotal;
  const tt0 = await db.ticketType.findUnique({ where: { id: ticketTypeId }, select: { eventId: true } });
  if (!tt0) throw notFound("Tipo de ingresso não encontrado.");
  const { organizationId } = await assertEventPermission(db, actor, tt0.eventId, "event:write");
  return db.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${tt0.eventId} FOR UPDATE`;
      const event = await tx.event.findUniqueOrThrow({ where: { id: tt0.eventId } });
      if (!EDITABLE.includes(effectiveEventStatus(event))) throw invalidState("Este evento não pode mais ser editado.");
      assertNotSuspended(event);
      const tt = await tx.ticketType.findUniqueOrThrow({ where: { id: ticketTypeId } });
      const hasOrders = (await tx.orderItem.count({ where: { ticketTypeId } })) > 0;
      if (hasOrders && !tt.seated) throw new AppError("VALIDATION", "Este ingresso já tem pedidos sem lugar marcado; crie outro tipo de ingresso para vender assentos.");

      // Um assento físico só pode estar num tipo de ingresso do evento. A trava do evento
      // serializa as gravações de grade, então a leitura abaixo não fica velha.
      const rowNames = [...new Set(desired.map((d) => d.row))];
      const elsewhere = await tx.seat.findMany({
        where: { eventId: tt.eventId, ticketTypeId: { not: ticketTypeId }, row: { in: rowNames } },
        select: { row: true, number: true, ticketType: { select: { name: true } } },
      });
      const owner = new Map(elsewhere.map((s) => [seatKey(s.row, s.number), s.ticketType.name]));
      const clashes = desired.filter((d) => owner.has(seatKey(d.row, d.number)));
      if (clashes.length) {
        const byType = new Map<string, Desired[]>();
        for (const c of clashes) {
          const name = owner.get(seatKey(c.row, c.number))!;
          byType.set(name, [...(byType.get(name) ?? []), c]);
        }
        const list = [...byType].map(([name, seats]) => `${describeSeats(seats)} (ingresso "${name}")`).join("; ");
        throw new AppError("VALIDATION", `Estes assentos já estão em outro tipo de ingresso deste evento: ${list}. Cada assento só pode ser vendido por um tipo; escolha outra fileira ou outra faixa.`);
      }

      const existing = await tx.seat.findMany({ where: { ticketTypeId } });
      const want = new Map(desired.map((d) => [d.label, d]));
      const occupied = existing.filter((s) => s.orderItemId);
      for (const s of occupied) {
        const d = want.get(s.label);
        if (!d) throw new AppError("VALIDATION", `O assento ${s.label} já foi reservado ou vendido e não pode sair da grade.`);
        if (d.blocked) throw new AppError("VALIDATION", `O assento ${s.label} já foi reservado ou vendido e não pode ser bloqueado.`);
      }
      const forSale = desired.filter((d) => !d.blocked).length;
      if (forSale < tt.quantitySold + tt.quantityReserved)
        throw new AppError("VALIDATION", `Assentos à venda insuficientes: há ${tt.quantitySold + tt.quantityReserved} vendidos ou reservados.`);
      // O mapa define a quantidade do tipo; mudar a quantidade exige confirmação explícita.
      if (forSale !== tt.quantityTotal && confirmQuantityTotal !== forSale)
        throw new AppError(
          "VALIDATION",
          `O mapa tem ${forSale} ${forSale === 1 ? "assento" : "assentos"} à venda e "${tt.name}" tem quantidade ${tt.quantityTotal}. Confirme a mudança da quantidade para ${forSale} ou ajuste o mapa (bloqueie ou remova assentos).`,
        );

      // Meia-entrada (L7c): o novo estoque não pode invadir a cota legal.
      const now = new Date();
      const half = await loadHalfPriceStateTx(tx, tt.eventId, now);
      const afterTypes = half.types.map((t) => (t.id === tt.id ? { ...t, quantityTotal: forSale } : t));
      const before = guardStockChange(half, afterTypes, half.input.capacity, now);

      const have = new Map(existing.map((s) => [s.label, s]));
      const remove = existing.filter((s) => !want.has(s.label)).map((s) => s.id);
      if (remove.length) await tx.seat.deleteMany({ where: { id: { in: remove }, orderItemId: null } });
      const create = desired.filter((d) => !have.has(d.label));
      if (create.length)
        await tx.seat.createMany({ data: create.map((d) => ({ eventId: tt.eventId, ticketTypeId, row: d.row, number: d.number, label: d.label, blocked: d.blocked })) });
      const toBlock = desired.filter((d) => d.blocked && have.has(d.label) && !have.get(d.label)!.blocked).map((d) => d.label);
      const toFree = desired.filter((d) => !d.blocked && have.get(d.label)?.blocked).map((d) => d.label);
      if (toBlock.length) await tx.seat.updateMany({ where: { ticketTypeId, label: { in: toBlock }, orderItemId: null }, data: { blocked: true } });
      if (toFree.length) await tx.seat.updateMany({ where: { ticketTypeId, label: { in: toFree } }, data: { blocked: false } });

      const updated = await tx.ticketType.update({ where: { id: ticketTypeId }, data: { seated: true, quantityTotal: forSale } });
      if (tt.quantityTotal !== forSale) {
        await audit(tx, {
          actorUserId: actor.id,
          organizationId,
          action: "half_price.stock_changed",
          entityType: "TicketType",
          entityId: ticketTypeId,
          metadata: { source: "seat_map.updated", eventId: tt.eventId, before: halfPriceSnapshot(before), after: halfPriceSnapshot(computeHalfPriceState(half.input, afterTypes, now)) },
        });
      }
      await audit(tx, {
        actorUserId: actor.id,
        organizationId,
        action: "seat_map.updated",
        entityType: "TicketType",
        entityId: ticketTypeId,
        metadata: { rows: new Set(desired.map((d) => d.row)).size, seats: desired.length, blocked: desired.length - forSale },
      });
      return updated;
    },
    { timeout: 60_000 },
  );
}

/** Desliga o lugar marcado (apaga a grade). Só antes de qualquer pedido do tipo. */
export async function disableSeating(db: Db, actor: Actor, ticketTypeId: string) {
  const tt0 = await db.ticketType.findUnique({ where: { id: ticketTypeId }, select: { eventId: true } });
  if (!tt0) throw notFound("Tipo de ingresso não encontrado.");
  const { organizationId } = await assertEventPermission(db, actor, tt0.eventId, "event:write");
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${tt0.eventId} FOR UPDATE`;
    assertNotSuspended(await tx.event.findUniqueOrThrow({ where: { id: tt0.eventId }, select: { suspendedAt: true, suspensionReason: true } }));
    if ((await tx.orderItem.count({ where: { ticketTypeId } })) > 0) throw new AppError("VALIDATION", "Este ingresso já tem pedidos; o lugar marcado não pode ser desligado.");
    await tx.seat.deleteMany({ where: { ticketTypeId } });
    await tx.ticketType.update({ where: { id: ticketTypeId }, data: { seated: false } });
    await audit(tx, { actorUserId: actor.id, organizationId, action: "seat_map.disabled", entityType: "TicketType", entityId: ticketTypeId });
  });
}

export type SeatStatus = "FREE" | "TAKEN" | "BLOCKED";
export type SeatMapRow = { row: string; seats: { id: string; label: string; number: number; status: SeatStatus }[] };

/** Grade em fileiras, na ordem em que foram criadas (A, B… ou a ordem do organizador). */
function toRows(seats: { id: string; row: string; number: number; label: string; status: SeatStatus }[]): SeatMapRow[] {
  const rows = new Map<string, SeatMapRow>();
  for (const s of seats) {
    const r = rows.get(s.row) ?? { row: s.row, seats: [] };
    r.seats.push({ id: s.id, label: s.label, number: s.number, status: s.status });
    rows.set(s.row, r);
  }
  for (const r of rows.values()) r.seats.sort((a, b) => a.number - b.number);
  return [...rows.values()];
}

/**
 * Mapa público de um tipo de ingresso com lugar marcado: só livre, ocupado ou bloqueado
 * (nunca quem comprou). Reserva pendente já vencida conta como livre: o próximo pedido a
 * libera sob a trava do evento. Null se o evento não está à venda ou o tipo não é de lugar marcado.
 */
export async function publicSeatMap(db: Db, ticketTypeId: string, now = new Date()) {
  const tt = await db.ticketType.findFirst({
    where: { id: ticketTypeId, seated: true, isHidden: false, event: reachableEventWhere(now) },
    select: { id: true, name: true, eventId: true },
  });
  if (!tt) return null;
  const order = { select: { order: { select: { status: true, expiresAt: true } } } } as const;
  const [seats, twins] = await Promise.all([
    db.seat.findMany({
      where: { ticketTypeId },
      orderBy: [{ createdAt: "asc" }, { row: "asc" }, { number: "asc" }],
      select: { id: true, row: true, number: true, label: true, blocked: true, orderItem: order },
    }),
    // Mapas antigos podem repetir o mesmo assento em dois tipos: ocupado num, ocupado no outro.
    db.seat.findMany({ where: { eventId: tt.eventId, ticketTypeId: { not: tt.id }, orderItemId: { not: null } }, select: { row: true, number: true, orderItem: order } }),
  ]);
  const held = (o: { status: string; expiresAt: Date } | undefined) => !!o && !(o.status === "PENDING_PAYMENT" && o.expiresAt <= now);
  const takenElsewhere = new Set(twins.filter((s) => held(s.orderItem?.order)).map((s) => seatKey(s.row, s.number)));
  return {
    ticketTypeId: tt.id,
    name: tt.name,
    rows: toRows(
      seats.map((s) => ({
        ...s,
        status: s.blocked ? "BLOCKED" : held(s.orderItem?.order) || takenElsewhere.has(seatKey(s.row, s.number)) ? "TAKEN" : "FREE",
      })),
    ),
  };
}

/** Grade atual para o editor do organizador (inclui quais assentos estão ocupados). */
export async function organizerSeatGrid(db: Db, actor: Actor, ticketTypeId: string) {
  const tt = await db.ticketType.findUnique({
    where: { id: ticketTypeId },
    select: { eventId: true, seated: true, name: true, quantityTotal: true, quantitySold: true, quantityReserved: true },
  });
  if (!tt) throw notFound("Tipo de ingresso não encontrado.");
  await assertEventPermission(db, actor, tt.eventId, "event:write");
  const [seats, others] = await Promise.all([
    db.seat.findMany({ where: { ticketTypeId }, orderBy: [{ createdAt: "asc" }, { row: "asc" }, { number: "asc" }] }),
    // Assentos de outros tipos do mesmo evento: o editor mostra em cinza, sem edição.
    db.seat.findMany({
      where: { eventId: tt.eventId, ticketTypeId: { not: ticketTypeId } },
      orderBy: [{ createdAt: "asc" }, { row: "asc" }, { number: "asc" }],
      select: { row: true, number: true, label: true, ticketType: { select: { name: true } } },
    }),
  ]);
  return {
    seated: tt.seated,
    ticketTypeName: tt.name,
    quantityTotal: tt.quantityTotal,
    committed: tt.quantitySold + tt.quantityReserved,
    rows: toRows(seats.map((s) => ({ ...s, status: s.blocked ? "BLOCKED" : s.orderItemId ? "TAKEN" : "FREE" }))),
    others: others.map((s) => ({ row: s.row, number: s.number, label: s.label, ticketTypeName: s.ticketType.name })),
  };
}

export { claimSeatsTx, releaseSeatsTx, seatLabelsFor } from "./seat-holds";
