// Relatórios calculados a partir do banco (pedidos, ingressos e razão).
import "server-only";
import { Prisma, type LedgerAccount } from "@/generated/prisma/client";
import type { Db } from "../db";
import { formatDateTimeShort } from "@/lib/datetime";
import { MANUAL_CHECKIN_REASON_LABELS, type ManualCheckinReasonValue } from "@/lib/manual-checkin";
import type { SalesPeriod } from "@/features/reports/period";
import { DEFAULT_ORDER_STATUSES, ORDER_LIST_METHODS, ORDER_LIST_STATUSES, type OrderListMethod, type OrderListStatus } from "@/features/reports/order-filters";
import { notFound } from "../errors";
import { effectiveEventStatus } from "@/lib/event-lifecycle";
import { assertEventPermission, assertOrgPermission, assertPlatformAdmin, roleHas, type Actor } from "../auth/permissions";
import { computeHalfPriceState, formatReleaseAt } from "@/features/half-price/quota";
import { HALF_PRICE_EVENT_SELECT, HALF_PRICE_TYPE_SELECT, halfPriceEventInput, loadHalfPriceStateTx } from "./half-price";

export async function organizerOverview(db: Db, actor: Actor, organizationId: string) {
  await assertOrgPermission(db, actor, organizationId, "org:read");
  const [eventsByStatus, ticketsByStatus] = await Promise.all([
    db.event.groupBy({ by: ["status"], where: { organizationId }, _count: true }),
    db.issuedTicket.groupBy({ by: ["status"], where: { event: { organizationId } }, _count: true }),
  ]);
  const ev = Object.fromEntries(eventsByStatus.map((r) => [r.status, r._count])) as Record<string, number>;
  const tk = Object.fromEntries(ticketsByStatus.map((r) => [r.status, r._count])) as Record<string, number>;
  return {
    totalEvents: Object.values(ev).reduce((a, b) => a + b, 0),
    publishedEvents: ev.PUBLISHED ?? 0,
    ticketsSold: (tk.VALID ?? 0) + (tk.CHECKED_IN ?? 0),
    ticketsRevoked: tk.REVOKED ?? 0,
    attendance: tk.CHECKED_IN ?? 0,
  };
}

export interface DashboardAlert {
  tone: "info" | "warning" | "danger";
  text: string;
  href?: string;
}

/** Transferência ainda pendente a menos disso do início do evento vira alerta no painel. */
export const PENDING_TRANSFER_ALERT_HOURS = 72;

/**
 * Dados do painel do organizador. Cada bloco respeita a permissão do papel:
 * financeiro (receita por evento) só com `finance:read` — os pedidos recentes vêm de
 * `listOrganizerOrders`, com filtros;
 * convites pendentes só com `members:manage`.
 */
export async function organizerDashboard(db: Db, actor: Actor, organizationId: string, now = new Date()) {
  const membership = await assertOrgPermission(db, actor, organizationId, "org:read");
  const canFinance = roleHas(membership.role, "finance:read");
  const canManage = roleHas(membership.role, "org:manage");
  const canMembers = roleHas(membership.role, "members:manage");
  const canWrite = roleHas(membership.role, "event:write");
  const canAttendees = roleHas(membership.role, "attendees:read");

  const [org, upcoming, pastCount, pendingReviewCount, invitesPending, pendingTransfers, openWindows] = await Promise.all([
    db.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { status: true, statusReason: true, paymentAccountStatus: true } }),
    db.event.findMany({
      // Só os que ainda não terminaram (pelo relógio, mesmo se o job atrasar).
      where: { organizationId, endsAt: { gt: now }, status: { in: ["DRAFT", "PENDING_REVIEW", "PUBLISHED"] } },
      orderBy: { startsAt: "asc" },
      take: 6,
      select: {
        id: true,
        title: true,
        slug: true,
        status: true,
        startsAt: true,
        timezone: true,
        capacity: true,
        moderationNote: true,
        _count: { select: { ticketTypes: true, staffAssignments: true } },
      },
    }),
    db.event.count({ where: { organizationId, endsAt: { lte: now } } }),
    db.event.count({ where: { organizationId, status: "PENDING_REVIEW" } }),
    canMembers
      ? db.organizationInvitation.count({ where: { organizationId, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } } })
      : Promise.resolve(null),
    db.ticketTransfer.groupBy({
      by: ["eventId"],
      where: { status: "PENDING", event: { organizationId, startsAt: { gt: now, lte: new Date(now.getTime() + PENDING_TRANSFER_ALERT_HOURS * 3_600_000) } } },
      _count: true,
    }),
    // Prorrogação só existe com a janela aberta, então qualquer linha com prazo futuro indica janela aberta.
    db.eventChange.findMany({
      where: { organizationId, relevant: true, refundUntil: { gt: now }, event: { status: "PUBLISHED" } },
      distinct: ["eventId"],
      select: { eventId: true, event: { select: { title: true } } },
    }),
  ]);

  const ticketRows = upcoming.length
    ? await db.issuedTicket.groupBy({ by: ["eventId", "status"], where: { eventId: { in: upcoming.map((e) => e.id) } }, _count: true })
    : [];
  const tickets = (eventId: string, statuses: string[]) =>
    ticketRows.filter((r) => r.eventId === eventId && statuses.includes(r.status)).reduce((s, r) => s + r._count, 0);

  const upcomingEvents = upcoming.map((e) => ({
    id: e.id,
    title: e.title,
    slug: e.slug,
    status: e.status,
    startsAt: e.startsAt,
    timezone: e.timezone,
    capacity: e.capacity,
    sold: tickets(e.id, ["VALID", "CHECKED_IN"]),
    checkedIn: tickets(e.id, ["CHECKED_IN"]),
    ticketTypeCount: e._count.ticketTypes,
  }));

  // Pendências acionáveis, da mais grave para a mais leve.
  const alerts: DashboardAlert[] = [];
  if (org.status === "SUSPENDED") alerts.push({ tone: "danger", text: `Organização suspensa: ${org.statusReason ?? "fale com o suporte"}.` });
  if (org.status === "REJECTED")
    alerts.push({ tone: "danger", text: `Cadastro recusado: ${org.statusReason ?? "sem motivo informado"}.`, href: canManage ? "/organizador/cadastro" : undefined });
  if (org.status === "PENDING_REVIEW") alerts.push({ tone: "warning", text: "Cadastro em análise. Você já pode criar rascunhos; a publicação é liberada após a aprovação." });
  if (org.status === "APPROVED" && org.paymentAccountStatus === "NOT_CONNECTED" && canManage)
    alerts.push({ tone: "warning", text: "Conecte a conta de recebimento para vender ingressos pagos.", href: "/organizador/configuracoes" });
  for (const e of upcoming) {
    const edit = canWrite ? `/organizador/eventos/${e.id}/editar` : undefined;
    if (e.status === "DRAFT" && e.moderationNote) alerts.push({ tone: "danger", text: `"${e.title}" foi devolvido pela moderação: ${e.moderationNote}`, href: edit });
    else if (e.status === "DRAFT" && e._count.ticketTypes === 0) alerts.push({ tone: "info", text: `"${e.title}" ainda não tem ingressos cadastrados.`, href: edit });
    const startsInMs = e.startsAt.getTime() - now.getTime();
    if (e.status === "PUBLISHED" && startsInMs < 7 * 86_400_000 && e._count.staffAssignments === 0 && canMembers)
      alerts.push({ tone: "info", text: `"${e.title}" começa em breve e não tem equipe de check-in atribuída.`, href: "/organizador/configuracoes" });
  }
  if (pendingTransfers.length) {
    const titles = new Map(
      (await db.event.findMany({ where: { id: { in: pendingTransfers.map((t) => t.eventId) } }, select: { id: true, title: true } })).map((e) => [e.id, e.title]),
    );
    for (const t of pendingTransfers)
      alerts.push({
        tone: "warning",
        text: `"${titles.get(t.eventId)}" começa em breve e tem ${t._count} transferência(s) de ingresso aguardando aceite.`,
        href: canAttendees ? `/organizador/participantes?evento=${t.eventId}` : undefined,
      });
  }
  for (const w of openWindows)
    alerts.push({ tone: "info", text: `"${w.event.title}" tem janela de reembolso por alteração aberta.`, href: `/organizador/eventos/${w.eventId}/editar` });
  if (pendingReviewCount > 0) alerts.push({ tone: "info", text: `${pendingReviewCount} evento(s) aguardando moderação da plataforma.` });
  if (invitesPending) alerts.push({ tone: "info", text: `${invitesPending} convite(s) de equipe aguardando aceite.`, href: "/organizador/configuracoes" });

  if (!canFinance) return { role: membership.role, upcomingEvents, pastCount, alerts, eventPerformance: null };

  const recentEvents = await db.event.findMany({
    where: { organizationId, status: { in: ["PUBLISHED", "COMPLETED", "CANCELLED"] } },
    orderBy: { startsAt: "desc" },
    take: 8,
    select: { id: true, title: true, status: true, endsAt: true, capacity: true },
  });
  const recentIds = recentEvents.map((e) => e.id);
  const [soldRows, revenueRows] = await Promise.all([
    recentIds.length ? db.issuedTicket.groupBy({ by: ["eventId"], where: { eventId: { in: recentIds }, status: { in: ["VALID", "CHECKED_IN"] } }, _count: true }) : [],
    // Razão só dos eventos mostrados (antes: o histórico inteiro da organização a cada abertura).
    recentIds.length
      ? db.$queryRaw<{ eventId: string; gross: bigint; refunds: bigint }[]>`
          SELECT o."eventId" AS "eventId",
            COALESCE(SUM(CASE WHEN l.type = 'SALE' AND l.account = 'CUSTOMER_FUNDS' AND l.direction = 'DEBIT' THEN l."amountCents" END), 0)::bigint AS gross,
            COALESCE(SUM(CASE WHEN l.type IN ('REFUND', 'CHARGEBACK') AND l.account = 'CUSTOMER_FUNDS' AND l.direction = 'CREDIT' THEN l."amountCents" END), 0)::bigint AS refunds
          FROM "FinancialLedgerEntry" l
          JOIN "Order" o ON o.id = l."orderId"
          WHERE l."organizationId" = ${organizationId} AND o."eventId" IN (${Prisma.join(recentIds)})
          GROUP BY o."eventId"`
      : [],
  ]);
  const revenue = new Map(revenueRows.map((r) => [r.eventId, { gross: Number(r.gross), refunds: Number(r.refunds) }]));
  const eventPerformance = recentEvents.map((e) => ({
    id: e.id,
    title: e.title,
    status: effectiveEventStatus(e, now),
    capacity: e.capacity,
    sold: soldRows.find((r) => r.eventId === e.id)?._count ?? 0,
    grossCents: revenue.get(e.id)?.gross ?? 0,
    refundCents: revenue.get(e.id)?.refunds ?? 0,
  }));
  return { role: membership.role, upcomingEvents, pastCount, alerts, eventPerformance };
}

/** Saldo por conta do razão (créditos − débitos), opcionalmente por evento. */
async function ledgerBalances(db: Db, where: { organizationId?: string; order?: { eventId: string } }) {
  const rows = await db.financialLedgerEntry.groupBy({ by: ["account", "direction", "type"], where, _sum: { amountCents: true } });
  const sum = (account: LedgerAccount, direction: "DEBIT" | "CREDIT", type?: string) =>
    rows.filter((r) => r.account === account && r.direction === direction && (!type || r.type === type)).reduce((s, r) => s + (r._sum.amountCents ?? 0), 0);
  const simulated = await db.financialLedgerEntry.count({ where: { ...where, isSimulated: true } });
  return {
    grossCents: sum("CUSTOMER_FUNDS", "DEBIT", "SALE"),
    refundCents: sum("CUSTOMER_FUNDS", "CREDIT", "REFUND"),
    chargebackCents: sum("CUSTOMER_FUNDS", "CREDIT", "CHARGEBACK"),
    platformFeeCents:
      sum("PLATFORM_COMMISSION", "CREDIT") - sum("PLATFORM_COMMISSION", "DEBIT") + sum("PLATFORM_SERVICE_FEE", "CREDIT") - sum("PLATFORM_SERVICE_FEE", "DEBIT"),
    processingFeeCents: sum("PROCESSING_FEES", "CREDIT") - sum("PROCESSING_FEES", "DEBIT"),
    // Líquido do organizador: o que ficou com ele menos o saldo devedor (split; ver ledger.ts).
    organizerNetCents:
      sum("ORGANIZER_PAYABLE", "CREDIT") - sum("ORGANIZER_PAYABLE", "DEBIT") - (sum("ORGANIZER_RECEIVABLE", "DEBIT") - sum("ORGANIZER_RECEIVABLE", "CREDIT")),
    /** Valor fixo retido que o split deixou com o organizador e ainda não foi compensado. */
    organizerDebtCents: sum("ORGANIZER_RECEIVABLE", "DEBIT") - sum("ORGANIZER_RECEIVABLE", "CREDIT"),
    includesSimulated: simulated > 0,
  };
}

export const PAYOUTS_PAGE_SIZE = 20;

export type PayoutState = "RELEASED" | "PENDING" | "REFUNDED" | "UNKNOWN";

/**
 * Repasses do provedor ao organizador (split): por pagamento, quando o dinheiro fica
 * disponível na conta dele e o líquido recebido, como o provedor informa (gravado na
 * sincronização do pagamento). A plataforma não guarda nem transfere valores: isto é só
 * acompanhamento. Sem dado do provedor (ex.: pagamento simulado), o líquido é estimado
 * pelo pedido (total − comissão − custo de processamento) e a situação fica "UNKNOWN".
 */
export async function organizerPayouts(db: Db, actor: Actor, organizationId: string, page = 1, now = new Date()) {
  await assertOrgPermission(db, actor, organizationId, "finance:read");
  const where: Prisma.PaymentWhereInput = { order: { organizationId }, status: { in: ["PAID", "DISPUTED", "REFUNDED", "CHARGED_BACK"] }, amountCents: { gt: 0 } };
  const [total, rows, [sums]] = await Promise.all([
    db.payment.count({ where }),
    db.payment.findMany({
      where,
      select: {
        id: true,
        status: true,
        method: true,
        isSimulated: true,
        amountCents: true,
        processingFeeCents: true,
        paidAt: true,
        createdAt: true,
        providerReleaseAt: true,
        providerReleaseStatus: true,
        providerNetCents: true,
        order: { select: { id: true, publicCode: true, totalCents: true, commissionCents: true, event: { select: { title: true } } } },
      },
      orderBy: [{ paidAt: "desc" }, { createdAt: "desc" }],
      skip: (Math.max(1, Math.trunc(page) || 1) - 1) * PAYOUTS_PAGE_SIZE,
      take: PAYOUTS_PAGE_SIZE,
    }),
    // Totais somados no banco, com as mesmas regras de `stateOf` e `estimate` abaixo (antes:
    // todos os pagamentos da organização carregados a cada abertura da página).
    db.$queryRaw<{ released: bigint | null; pending: bigint | null; next_release: Date | null }[]>`
      WITH p AS (
        SELECT pay."providerReleaseAt" AS release_at,
               COALESCE(pay."providerNetCents", o."totalCents" - o."commissionCents" - COALESCE(pay."processingFeeCents", 0)) AS net,
               CASE
                 WHEN pay.status IN ('REFUNDED', 'CHARGED_BACK') THEN 'REFUNDED'
                 WHEN pay."providerReleaseStatus" = 'released'
                   OR (pay."providerReleaseAt" <= ${now} AND pay."providerReleaseStatus" IS DISTINCT FROM 'pending') THEN 'RELEASED'
                 WHEN pay."providerReleaseAt" IS NOT NULL OR pay."providerReleaseStatus" = 'pending' THEN 'PENDING'
                 ELSE 'UNKNOWN'
               END AS state
          FROM "Payment" pay JOIN "Order" o ON o.id = pay."orderId"
         WHERE o."organizationId" = ${organizationId}
           AND pay.status IN ('PAID', 'DISPUTED', 'REFUNDED', 'CHARGED_BACK')
           AND pay."amountCents" > 0
      )
      SELECT SUM(net) FILTER (WHERE state = 'RELEASED')::bigint AS released,
             SUM(net) FILTER (WHERE state = 'PENDING')::bigint AS pending,
             MIN(release_at) FILTER (WHERE state = 'PENDING') AS next_release
        FROM p`,
  ]);
  const estimate = (p: { providerNetCents: number | null; processingFeeCents: number | null; order: { totalCents: number; commissionCents: number } }) =>
    p.providerNetCents ?? p.order.totalCents - p.order.commissionCents - (p.processingFeeCents ?? 0);
  const stateOf = (p: { status: string; providerReleaseAt: Date | null; providerReleaseStatus: string | null }): PayoutState => {
    if (p.status === "REFUNDED" || p.status === "CHARGED_BACK") return "REFUNDED";
    if (p.providerReleaseStatus === "released" || (p.providerReleaseAt && p.providerReleaseAt <= now && p.providerReleaseStatus !== "pending")) return "RELEASED";
    if (p.providerReleaseAt || p.providerReleaseStatus === "pending") return "PENDING";
    return "UNKNOWN";
  };
  const releasedCents = Number(sums?.released ?? 0);
  const pendingCents = Number(sums?.pending ?? 0);
  const nextReleaseAt = sums?.next_release ? new Date(sums.next_release) : null;
  return {
    total,
    page: Math.min(Math.max(1, Math.trunc(page) || 1), Math.max(1, Math.ceil(total / PAYOUTS_PAGE_SIZE))),
    pageCount: Math.max(1, Math.ceil(total / PAYOUTS_PAGE_SIZE)),
    releasedCents,
    pendingCents,
    nextReleaseAt,
    items: rows.map((p) => ({
      id: p.id,
      orderId: p.order.id,
      orderCode: p.order.publicCode,
      eventTitle: p.order.event.title,
      method: p.method,
      paidAt: p.paidAt ?? p.createdAt,
      amountCents: p.amountCents,
      netCents: stateOf(p) === "REFUNDED" ? 0 : estimate(p),
      netFromProvider: p.providerNetCents !== null,
      releaseAt: p.providerReleaseAt,
      state: stateOf(p),
      isSimulated: p.isSimulated,
    })),
  };
}

export async function organizerFinancials(db: Db, actor: Actor, organizationId: string) {
  await assertOrgPermission(db, actor, organizationId, "finance:read");
  const [balances, settlements, org] = await Promise.all([
    ledgerBalances(db, { organizationId }),
    db.organizerSettlement.findMany({ where: { organizationId }, orderBy: { periodStart: "desc" }, take: 10 }),
    db.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { paymentAccountStatus: true } }),
  ]);
  return { ...balances, settlements, paymentAccountStatus: org.paymentAccountStatus };
}

export async function dailySales(db: Db, actor: Actor, organizationId: string, days = 30) {
  await assertOrgPermission(db, actor, organizationId, "finance:read");
  const since = new Date(Date.now() - days * 86_400_000);
  const rows = await db.$queryRaw<{ day: string; total: bigint; orders: number }[]>`
    SELECT to_char(("paidAt" AT TIME ZONE 'America/Sao_Paulo')::date, 'YYYY-MM-DD') AS day,
           SUM("totalCents")::bigint AS total, COUNT(*)::int AS orders
    FROM "Order"
    WHERE "organizationId" = ${organizationId} AND "paidAt" >= ${since}
      AND status IN ('PAID', 'REFUND_PENDING', 'REFUNDED', 'DISPUTED')
    GROUP BY 1 ORDER BY 1`;
  const byDay = new Map(rows.map((r) => [r.day, r]));
  return Array.from({ length: days }, (_, i) => {
    const d = new Date(Date.now() - (days - 1 - i) * 86_400_000);
    const key = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(d);
    return { day: key, totalCents: Number(byDay.get(key)?.total ?? 0), orders: byDay.get(key)?.orders ?? 0 };
  });
}

export async function eventSalesSummary(db: Db, actor: Actor, eventId: string) {
  await assertEventPermission(db, actor, eventId, "finance:read");
  const event = await db.event.findUniqueOrThrow({ where: { id: eventId }, include: { ticketTypes: { orderBy: { sortOrder: "asc" } } } });
  const { state } = await loadHalfPriceStateTx(db, eventId);
  return {
    event,
    balances: await ledgerBalances(db, { order: { eventId } }),
    // Cota e uso vêm do estado do backend (L7c): cota legal sobre o estoque elegível.
    halfPrice: {
      quota: state.applicable ? state.quota : null,
      used: state.halfCommitted,
      status: state.status,
    },
  };
}

/**
 * Ingressos do evento com o titular ATUAL (R6): depois de uma transferência aceita,
 * `holderUserId`, `holderName` e `holderEmail` são do novo titular; o comprador
 * (quem pagou) continua no pedido. `transferred` = o titular não é mais o comprador.
 */
const ATTENDEE_INCLUDE = {
  ticketType: { select: { name: true, kind: true } },
  order: { select: { publicCode: true, buyerEmail: true } },
  holder: { select: { name: true, email: true } },
  transfers: { where: { status: "PENDING" }, select: { toEmail: true, expiresAt: true }, take: 1 },
  _count: { select: { transfers: true } },
} satisfies Prisma.IssuedTicketInclude;
const ATTENDEE_ORDER = [{ issuedAt: "asc" }, { sequence: "asc" }] satisfies Prisma.IssuedTicketOrderByWithRelationInput[];

function attendeeRow({ holder, transfers, _count, ...t }: Prisma.IssuedTicketGetPayload<{ include: typeof ATTENDEE_INCLUDE }>) {
  return {
    ...t,
    holderName: t.holderName ?? holder.name,
    holderEmail: t.holderEmail ?? holder.email,
    transferred: t.holderUserId !== t.userId,
    pendingTransfer: transfers[0] ?? null,
    transferCount: _count.transfers,
  };
}

/** Todos os participantes do evento (exportação CSV). Na tela, use listAttendeesPage. */
export async function listAttendees(db: Db, actor: Actor, eventId: string) {
  await assertEventPermission(db, actor, eventId, "attendees:read");
  const rows = await db.issuedTicket.findMany({ where: { eventId }, include: ATTENDEE_INCLUDE, orderBy: ATTENDEE_ORDER });
  return rows.map(attendeeRow);
}

export const ATTENDEES_PAGE_SIZE = 50;
export type AttendeeStatusFilter = "VALID" | "CHECKED_IN" | "REVOKED";

/**
 * Participantes de um evento, uma página por vez, com busca (nome ou e-mail do titular,
 * código do ingresso ou do pedido) e filtro de situação. Os totais são do evento inteiro.
 */
export async function listAttendeesPage(
  db: Db,
  actor: Actor,
  eventId: string,
  opts: { page?: number; q?: string; status?: AttendeeStatusFilter; pageSize?: number } = {},
) {
  await assertEventPermission(db, actor, eventId, "attendees:read");
  const pageSize = opts.pageSize ?? ATTENDEES_PAGE_SIZE;
  const q = opts.q?.trim().slice(0, 100) ?? "";
  const text = { contains: q, mode: "insensitive" as const };
  const where: Prisma.IssuedTicketWhereInput = {
    eventId,
    ...(opts.status ? { status: opts.status } : {}),
    ...(q
      ? {
          OR: [
            { code: text },
            { order: { publicCode: text } },
            { holderName: text },
            { holderEmail: text },
            // Sem nome/e-mail no ingresso, vale o da conta do titular (como na tela).
            { holderName: null, holder: { name: text } },
            { holderEmail: null, holder: { email: text } },
          ],
        }
      : {}),
  };
  const [matching, byStatus, transferredRows] = await Promise.all([
    db.issuedTicket.count({ where }),
    db.issuedTicket.groupBy({ by: ["status"], where: { eventId }, _count: { _all: true } }),
    db.$queryRaw<{ n: bigint }[]>`SELECT count(*) AS n FROM "IssuedTicket" WHERE "eventId" = ${eventId} AND "holderUserId" <> "userId"`,
  ]);
  const pageCount = Math.max(1, Math.ceil(matching / pageSize));
  const page = Math.min(Math.max(1, Math.floor(opts.page ?? 1) || 1), pageCount);
  const rows = await db.issuedTicket.findMany({ where, include: ATTENDEE_INCLUDE, orderBy: ATTENDEE_ORDER, skip: (page - 1) * pageSize, take: pageSize });
  const of = (st: string) => byStatus.find((r) => r.status === st)?._count._all ?? 0;
  return {
    rows: rows.map(attendeeRow),
    matching,
    page,
    pageCount,
    totals: { tickets: byStatus.reduce((n, r) => n + r._count._all, 0), checkedIn: of("CHECKED_IN"), transferred: Number(transferredRows[0]?.n ?? 0) },
  };
}

export type TransferHistoryRow = Awaited<ReturnType<typeof listTransferHistory>>[number];

/**
 * Histórico de transferências dos ingressos do evento (de → para, datas, situação),
 * mais antigo primeiro. Dados pessoais: mesma permissão da lista de participantes.
 * Nunca devolve token, IP nem user agent. Com `ticketId`, só daquele(s) ingresso(s).
 */
export async function listTransferHistory(db: Db, actor: Actor, eventId: string, ticketId?: string | string[]) {
  await assertEventPermission(db, actor, eventId, "attendees:read");
  return db.ticketTransfer.findMany({
    where: { eventId, ticket: { eventId }, ...(ticketId === undefined ? {} : { ticketId: Array.isArray(ticketId) ? { in: ticketId } : ticketId }) },
    select: {
      id: true,
      ticketId: true,
      initiatedBy: true,
      fromHolderName: true,
      fromHolderEmail: true,
      toHolderName: true,
      toEmail: true,
      status: true,
      createdAt: true,
      expiresAt: true,
      decidedAt: true,
      ticket: { select: { code: true } },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
}

/** Célula CSV entre aspas, com fórmulas de planilha neutralizadas. */
export function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  // Neutraliza injeção de fórmulas em planilhas.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** CSV com BOM UTF-8 (o Excel reconhece acentos) e quebra de linha CRLF. */
export function toCsv(rows: unknown[][], sep = ","): string {
  return "﻿" + rows.map((r) => r.map(csvCell).join(sep)).join("\r\n");
}

const CHECKIN_RESULT_LABEL: Record<string, string> = {
  ADMITTED: "Entrada liberada",
  DUPLICATE: "Já utilizado",
  WRONG_EVENT: "Outro evento",
  REVOKED: "Cancelado/reembolsado",
  INVALID: "QR inválido",
  EVENT_NOT_ACTIVE: "Portaria fechada",
};

/** CSV do histórico do check-in: uma linha por leitura, horário no fuso do evento. */
export function checkinHistoryToCsv(
  items: {
    scannedAt: Date;
    result: string;
    offline: boolean;
    offlineLocalResult: string | null;
    divergence: string | null;
    // Opcionais: quem monta o CSV sem as colunas novas continua funcionando.
    method?: string;
    manualReason?: string | null;
    ticket: { code: string; holderName: string | null } | null;
    scannedBy: { name: string };
  }[],
  timezone: string,
  truncated: boolean,
): string {
  const rows: unknown[][] = [["Quando", "Resultado", "Código do ingresso", "Titular", "Leitor (equipe)", "Origem", "Resultado no aparelho", "Divergência", "Entrada", "Motivo (sem QR)"]];
  for (const i of items) {
    rows.push([
      formatDateTimeShort(i.scannedAt, timezone),
      CHECKIN_RESULT_LABEL[i.result] ?? i.result,
      i.ticket?.code ?? "",
      i.ticket?.holderName ?? "",
      i.scannedBy.name,
      i.offline ? "Offline" : "Online",
      i.offlineLocalResult ? (CHECKIN_RESULT_LABEL[i.offlineLocalResult] ?? i.offlineLocalResult) : "",
      i.divergence ?? "",
      i.method === "MANUAL" ? "Sem QR" : "QR",
      i.manualReason ? (MANUAL_CHECKIN_REASON_LABELS[i.manualReason as ManualCheckinReasonValue] ?? i.manualReason) : "",
    ]);
  }
  if (truncated) rows.push(["Exportação limitada; filtre por resultado ou origem para ver o restante."]);
  return toCsv(rows);
}

export function attendeesToCsv(rows: Awaited<ReturnType<typeof listAttendees>>): string {
  const header = ["codigo", "titular", "email_titular", "conta_titular", "transferido", "transferencia_pendente", "tipo", "status", "check_in", "pedido"];
  return toCsv([
    header,
    ...rows.map((t) => [
      t.code,
      t.holderName,
      t.holderEmail,
      t.holderUserId,
      t.transferred ? "sim" : "não",
      t.pendingTransfer ? "sim" : "não",
      t.ticketType.name,
      t.status,
      t.checkedInAt?.toISOString() ?? "",
      t.order.publicCode,
    ]),
  ]);
}

/**
 * Situação da meia-entrada de um evento (R7 do decreto). Só números agregados —
 * nenhum dado pessoal. "Vendidas" é monotônico (inclui as depois reembolsadas
 * ou canceladas), como no estoque; a cota restante segue a regra do checkout:
 * cota − (vendidas + reservadas).
 */
export async function halfPriceReport(db: Db, actor: Actor, eventId: string, now = new Date()) {
  await assertEventPermission(db, actor, eventId, "finance:read");
  const event = await db.event.findUniqueOrThrow({
    where: { id: eventId },
    select: {
      id: true,
      title: true,
      slug: true,
      startsAt: true,
      timezone: true,
      capacity: true,
      halfPriceQuotaBps: true,
      organizationId: true,
      ticketTypes: { where: { kind: "HALF_PRICE" }, select: { quantitySold: true, quantityReserved: true } },
    },
  });
  const [ticketRows, dayRows] = await Promise.all([
    db.issuedTicket.groupBy({ by: ["status", "revocationReason"], where: { eventId, ticketType: { kind: "HALF_PRICE" } }, _count: true }),
    db.$queryRaw<{ day: string; half: number; halfFaceCents: bigint; total: number }[]>`
      SELECT to_char((o."paidAt" AT TIME ZONE ${event.timezone})::date, 'YYYY-MM-DD') AS day,
             COALESCE(SUM(CASE WHEN i.kind = 'HALF_PRICE' THEN i.quantity END), 0)::int AS half,
             COALESCE(SUM(CASE WHEN i.kind = 'HALF_PRICE' THEN i.quantity::bigint * i."unitPriceCents" END), 0)::bigint AS "halfFaceCents",
             SUM(i.quantity)::int AS total
      FROM "Order" o
      JOIN "OrderItem" i ON i."orderId" = o.id
      WHERE o."eventId" = ${eventId} AND o."paidAt" IS NOT NULL
        AND o.status IN ('PAID', 'REFUND_PENDING', 'REFUNDED', 'DISPUTED')
      GROUP BY 1 ORDER BY 1`,
  ]);
  const count = (pred: (r: (typeof ticketRows)[number]) => boolean) => ticketRows.filter(pred).reduce((s, r) => s + r._count, 0);
  const sold = event.ticketTypes.reduce((s, t) => s + t.quantitySold, 0);
  const reserved = event.ticketTypes.reduce((s, t) => s + t.quantityReserved, 0);
  // Cota, limite e saldo: o estado do backend (L7c), nunca uma fórmula local.
  const { state } = await loadHalfPriceStateTx(db, eventId, now);
  const quota = state.applicable ? state.quota : null;
  return {
    event,
    generatedAt: now,
    capacity: event.capacity,
    quotaBps: event.halfPriceQuotaBps,
    quota,
    halfLimit: state.applicable && Number.isFinite(state.halfLimit) ? state.halfLimit : null,
    eligibleStock: state.eligibleStock,
    reserveStatus: state.status,
    deadlineHours: state.deadlineHours,
    releaseAt: state.releaseAt,
    sold,
    reserved,
    refunded: count((r) => r.status === "REVOKED" && r.revocationReason === "REFUNDED"),
    cancelled: count((r) => r.status === "REVOKED" && r.revocationReason === "EVENT_CANCELLED"),
    otherRevoked: count((r) => r.status === "REVOKED" && r.revocationReason !== "REFUNDED" && r.revocationReason !== "EVENT_CANCELLED"),
    valid: count((r) => r.status === "VALID"),
    checkedIn: count((r) => r.status === "CHECKED_IN"),
    remaining: state.applicable ? state.balance : null,
    byDay: dayRows.map((r) => ({ day: r.day, halfSold: r.half, halfFaceCents: Number(r.halfFaceCents), totalSold: r.total })),
  };
}

const HALF_RESERVE_STATUS_LABEL = {
  RESERVED: "Reservada",
  RELEASED: "Liberada",
  EXHAUSTED: "Cota atingida",
  NOT_APPLICABLE: "Não se aplica",
} as const;

/**
 * Controle de meia-entrada do evento (L7c): o estado do backend (`computeHalfPriceState`),
 * sem nenhum cálculo no frontend. Mesma permissão dos relatórios do evento (`finance:read`);
 * evento de outra organização → FORBIDDEN. Só números agregados.
 */
export async function halfPriceControl(db: Db, actor: Actor, eventId: string, now = new Date()) {
  await assertEventPermission(db, actor, eventId, "finance:read");
  const { event, types, state } = await loadHalfPriceStateTx(db, eventId, now);
  const info = await db.event.findUniqueOrThrow({ where: { id: eventId }, select: { title: true, slug: true, status: true } });
  const sum = (xs: typeof types) => xs.reduce((s, t) => s + t.quantityTotal, 0);
  return {
    eventId,
    title: info.title,
    eventStatus: info.status,
    timezone: event.timezone,
    startsAt: event.startsAt,
    generatedAt: now,
    regime: event.halfPriceRegime,
    regimeNote: event.halfPriceRegimeNote,
    /** Limite configurado pelo organizador, em % (null = sem limite). Abaixo de 40% vale 40%. */
    configuredLimitPercent: event.halfPriceQuotaBps === null ? null : event.halfPriceQuotaBps / 100,
    status: state.status,
    notApplicableReason: state.notApplicableReason,
    applicable: state.applicable,
    reserveActive: state.reserveActive,
    eligibleStock: state.eligibleStock,
    quota: state.quota,
    /** null = sem limite além da cota. */
    halfLimit: Number.isFinite(state.halfLimit) ? state.halfLimit : null,
    halfSold: state.halfSold,
    halfReserved: state.halfReserved,
    halfCommitted: state.halfCommitted,
    balance: state.balance,
    deadlineHours: state.deadlineHours,
    releaseAt: state.releaseAt,
    releaseAtLabel: formatReleaseAt(state.releaseAt, event.timezone),
    physicalCapacity: state.physicalCapacity,
    eventCapacity: state.eventCapacity,
    /** Estoque à venda ao público (tipos não ocultos) e das meias. */
    onSaleStock: sum(types.filter((t) => !t.isHidden)),
    halfStock: sum(types.filter((t) => t.kind === "HALF_PRICE")),
    /** Indisponíveis para a inteira por causa da reserva. */
    unavailableForFull: state.blocked,
    fullAvailable: state.fullAvailable,
    halfAvailable: state.halfAvailable,
    warnings: state.warnings,
  };
}

/** Uma linha por evento da organização para a tela de vendas: cota, meias e saldo do estado do backend. */
export async function organizerHalfPriceSummary(db: Db, actor: Actor, organizationId: string, now = new Date()) {
  await assertOrgPermission(db, actor, organizationId, "finance:read");
  const events = await db.event.findMany({
    where: { organizationId },
    orderBy: { startsAt: "desc" },
    select: { ...HALF_PRICE_EVENT_SELECT, title: true, ticketTypes: { select: HALF_PRICE_TYPE_SELECT } },
  });
  return events.map(({ ticketTypes, title, ...event }) => {
    const state = computeHalfPriceState(halfPriceEventInput(event), ticketTypes, now);
    return {
      id: event.id,
      title,
      status: state.status,
      quota: state.applicable ? state.quota : null,
      halfCommitted: state.halfCommitted,
      balance: state.applicable ? state.balance : null,
      totalSold: ticketTypes.reduce((s, t) => s + t.quantitySold, 0),
    };
  });
}

const decimalBR = (n: number) => String(n).replace(".", ",");
const centsBR = (c: number) => (c / 100).toFixed(2).replace(".", ",");

/** Separador ";" e decimal com vírgula: o Excel em pt-BR abre em colunas. */
export function halfPriceReportToCsv(r: Awaited<ReturnType<typeof halfPriceReport>>): string {
  const noQuota = "Não se aplica";
  const noLimit = "Sem limite definido";
  return toCsv(
    [
      ["Indicador", "Valor"],
      ["Evento", r.event.title],
      ["Início do evento", formatDateTimeShort(r.event.startsAt, r.event.timezone)],
      ["Capacidade", r.capacity],
      ["Cota de meia-entrada (%)", r.quotaBps === null ? noLimit : decimalBR(r.quotaBps / 100)],
      ["Cota de meia-entrada (ingressos)", r.quota ?? noQuota],
      ["Meias vendidas (inclui reembolsadas e canceladas)", r.sold],
      ["Meias reservadas (pagamento pendente)", r.reserved],
      ["Meias reembolsadas", r.refunded],
      ["Meias canceladas (evento cancelado)", r.cancelled],
      ["Meias revogadas por outro motivo", r.otherRevoked],
      ["Meias válidas sem check-in", r.valid],
      ["Meias com check-in", r.checkedIn],
      ["Cota restante", r.remaining ?? noQuota],
      ["Gerado em", formatDateTimeShort(r.generatedAt, r.event.timezone)],
      ["Estoque elegível (base da cota)", r.eligibleStock],
      ["Limite de meia-entrada (ingressos)", r.halfLimit ?? noLimit],
      ["Situação da reserva", HALF_RESERVE_STATUS_LABEL[r.reserveStatus]],
      ["Prazo da reserva (horas antes do início)", r.deadlineHours],
      ["Liberação da reserva", formatReleaseAt(r.releaseAt, r.event.timezone)],
      [],
      ["Data da venda", "Meias vendidas", "Valor de face das meias (R$)", "Ingressos vendidos (todos os tipos)"],
      ...r.byDay.map((d) => [d.day.split("-").reverse().join("/"), d.halfSold, centsBR(d.halfFaceCents), d.totalSold]),
    ],
    ";",
  );
}

export async function adminStats(db: Db, admin: Actor) {
  assertPlatformAdmin(admin);
  const [orgs, events, ordersByStatus, users, balances, refundsByStatus, webhooksFailed] = await Promise.all([
    db.organization.groupBy({ by: ["status"], _count: true }),
    db.event.groupBy({ by: ["status"], _count: true }),
    db.order.groupBy({ by: ["status"], _count: true, _sum: { totalCents: true } }),
    db.user.count(),
    ledgerBalances(db, {}),
    db.refund.groupBy({ by: ["status"], _count: true }),
    db.paymentWebhookEvent.count({ where: { processedAt: null } }),
  ]);
  const toMap = (rows: { status: string; _count: number }[]) => Object.fromEntries(rows.map((r) => [r.status, r._count])) as Record<string, number>;
  return {
    orgs: toMap(orgs),
    events: toMap(events),
    orders: toMap(ordersByStatus),
    users,
    balances,
    refunds: toMap(refundsByStatus),
    webhooksPending: webhooksFailed,
  };
}

// ── Cupons e origem das vendas (ADR 0002) ──
// Só pedidos PAID: pendentes, expirados e reembolsados ficam de fora. Valores de
// ingresso são líquidos de desconto (`subtotalCents`), sem taxa de serviço.

/** Vendas por origem: link rastreado, senão utm_source, senão "direto". */
export async function salesBySource(db: Db, actor: Actor, organizationId: string) {
  await assertOrgPermission(db, actor, organizationId, "finance:read");
  const groups = await db.order.groupBy({
    by: ["trackingLinkId", "utmSource"],
    where: { organizationId, status: "PAID" },
    _count: { _all: true },
    _sum: { subtotalCents: true, discountCents: true },
  });
  const linkIds = groups.flatMap((g) => (g.trackingLinkId ? [g.trackingLinkId] : []));
  const links = await db.trackingLink.findMany({
    where: { id: { in: linkIds }, organizationId },
    select: { id: true, name: true, code: true, event: { select: { title: true } } },
  });
  return groups
    .map((g) => {
      const link = links.find((l) => l.id === g.trackingLinkId);
      return {
        key: g.trackingLinkId ?? `utm:${g.utmSource ?? ""}`,
        kind: link ? ("link" as const) : g.utmSource ? ("utm" as const) : ("direct" as const),
        label: link ? link.name : (g.utmSource ?? "Direto / sem origem"),
        detail: link ? `${link.event.title} · /r/${link.code}${g.utmSource ? ` · ${g.utmSource}` : ""}` : null,
        orders: g._count._all,
        netTicketCents: g._sum.subtotalCents ?? 0,
        discountCents: g._sum.discountCents ?? 0,
      };
    })
    .sort((a, b) => b.netTicketCents - a.netTicketCents);
}

/** Uso de cada cupom da organização: resgates, pedidos pagos, desconto concedido e valor vendido. */
export async function couponUsage(db: Db, actor: Actor, organizationId: string) {
  await assertOrgPermission(db, actor, organizationId, "finance:read");
  const [coupons, paid] = await Promise.all([
    db.coupon.findMany({
      where: { organizationId },
      select: {
        id: true,
        code: true,
        discountType: true,
        percentBps: true,
        amountCents: true,
        maxUses: true,
        timesReserved: true,
        timesRedeemed: true,
        disabledAt: true,
        event: { select: { title: true } },
      },
      orderBy: { createdAt: "desc" },
    }),
    db.order.groupBy({
      by: ["couponId"],
      where: { organizationId, status: "PAID", couponId: { not: null } },
      _count: { _all: true },
      _sum: { subtotalCents: true, discountCents: true },
    }),
  ]);
  return coupons.map((c) => {
    const g = paid.find((p) => p.couponId === c.id);
    return {
      id: c.id,
      code: c.code,
      eventTitle: c.event?.title ?? null,
      discountType: c.discountType,
      percentBps: c.percentBps,
      amountCents: c.amountCents,
      maxUses: c.maxUses,
      timesReserved: c.timesReserved,
      timesRedeemed: c.timesRedeemed,
      disabled: c.disabledAt !== null,
      paidOrders: g?._count._all ?? 0,
      discountCents: g?._sum.discountCents ?? 0,
      netTicketCents: g?._sum.subtotalCents ?? 0,
    };
  });
}

// ───────────────────────────── Relatório de vendas por período ─────────────────────────────
//
// "Vendido" = pedido que chegou a ser pago (`paidAt` no período), inclusive os que
// depois foram reembolsados ou contestados: assim o número de um período fechado não
// muda quando alguém pede reembolso depois. Reembolsos aparecem à parte.
// Valores de ingresso são líquidos de desconto (`unitPriceCents`), sem taxa de serviço.

const SOLD_STATUSES = Prisma.sql`('PAID', 'REFUND_PENDING', 'REFUNDED', 'DISPUTED')`;
const REFUND_STATUSES = Prisma.sql`('REFUND_PENDING', 'REFUNDED')`;
// Reembolsos que contam (integrais e parciais): todos menos os desfeitos pelo admin. Por
// pedido (LATERAL, pelo índice de orderId): antes era uma subconsulta agrupada sobre os
// reembolsos da plataforma inteira em todo relatório. `cents` é NULL sem reembolso.
const COUNTED_REFUNDS = Prisma.sql`LEFT JOIN LATERAL (
  SELECT SUM(r."amountCents") AS cents FROM "Refund" r WHERE r."orderId" = o.id AND r.status <> 'REJECTED') rf ON TRUE`;
// Ingressos cobertos por reembolso parcial, por item (o integral conta o item inteiro).
const PARTIAL_REFUND_TICKETS = Prisma.sql`LEFT JOIN LATERAL (
  SELECT COUNT(*) AS c FROM "IssuedTicket" t JOIN "Refund" r ON r.id = t."refundId"
   WHERE t."orderItemId" = oi.id AND r.partial AND r.status <> 'REJECTED') pt ON TRUE`;

export interface SalesFilters {
  eventId?: string | null;
  period: Pick<SalesPeriod, "from" | "to">;
}

function salesWhere(organizationId: string, f: SalesFilters) {
  return Prisma.sql`o."organizationId" = ${organizationId}
    AND o.status::text IN ${SOLD_STATUSES}
    AND o."paidAt" IS NOT NULL
    ${f.period.from ? Prisma.sql`AND o."paidAt" >= ${f.period.from}` : Prisma.empty}
    ${f.period.to ? Prisma.sql`AND o."paidAt" < ${f.period.to}` : Prisma.empty}
    ${f.eventId ? Prisma.sql`AND o."eventId" = ${f.eventId}` : Prisma.empty}`;
}

async function assertEventInOrg(db: Db, organizationId: string, eventId: string | null | undefined) {
  if (!eventId) return;
  const ev = await db.event.findFirst({ where: { id: eventId, organizationId }, select: { id: true } });
  if (!ev) throw notFound("Evento não encontrado.");
}

const num = (v: bigint | number | null | undefined) => Number(v ?? 0);

/** Totais, vendas por tipo de ingresso e por evento, no período e (opcional) num evento. */
export async function salesReport(db: Db, actor: Actor, organizationId: string, f: SalesFilters, now = new Date()) {
  await assertOrgPermission(db, actor, organizationId, "finance:read");
  await assertEventInOrg(db, organizationId, f.eventId);
  const where = salesWhere(organizationId, f);
  const [[totals], [items], byType, byEvent] = await Promise.all([
    db.$queryRaw<{ orders: number; gross: bigint | null; ticket_net: bigint | null; discount: bigint | null; service_fee: bigint | null; refunded_orders: number; refunded: bigint | null }[]>`
      SELECT COUNT(*)::int AS orders, SUM(o."totalCents")::bigint AS gross, SUM(o."subtotalCents")::bigint AS ticket_net,
             SUM(o."discountCents")::bigint AS discount, SUM(o."serviceFeeCents")::bigint AS service_fee,
             (COUNT(*) FILTER (WHERE rf.cents IS NOT NULL))::int AS refunded_orders,
             SUM(rf.cents)::bigint AS refunded
      FROM "Order" o ${COUNTED_REFUNDS} WHERE ${where}`,
    db.$queryRaw<{ tickets: bigint | null }[]>`
      SELECT SUM(oi.quantity)::bigint AS tickets FROM "OrderItem" oi JOIN "Order" o ON o.id = oi."orderId" WHERE ${where}`,
    db.$queryRaw<{ ticket_type_id: string; name: string; kind: string; event_id: string; event_title: string; price_cents: number; tickets: bigint; net: bigint; discount: bigint; refunded_tickets: bigint }[]>`
      SELECT oi."ticketTypeId" AS ticket_type_id, tt.name, tt.kind::text AS kind, e.id AS event_id, e.title AS event_title,
             tt."priceCents" AS price_cents,
             SUM(oi.quantity)::bigint AS tickets,
             SUM(oi."unitPriceCents" * oi.quantity)::bigint AS net,
             SUM(oi."discountPerUnitCents" * oi.quantity)::bigint AS discount,
             COALESCE(SUM(CASE WHEN o.status::text IN ${REFUND_STATUSES} THEN oi.quantity ELSE COALESCE(pt.c, 0) END), 0)::bigint AS refunded_tickets
      FROM "OrderItem" oi
      JOIN "Order" o ON o.id = oi."orderId"
      ${PARTIAL_REFUND_TICKETS}
      JOIN "TicketType" tt ON tt.id = oi."ticketTypeId"
      JOIN "Event" e ON e.id = o."eventId"
      WHERE ${where}
      GROUP BY oi."ticketTypeId", tt.name, tt.kind, tt."sortOrder", tt."priceCents", e.id, e.title, e."startsAt"
      ORDER BY e."startsAt" DESC, tt."sortOrder" ASC`,
    db.$queryRaw<{ event_id: string; title: string; starts_at: Date; timezone: string; orders: number; gross: bigint; ticket_net: bigint }[]>`
      SELECT e.id AS event_id, e.title, e."startsAt" AS starts_at, e.timezone,
             COUNT(*)::int AS orders, SUM(o."totalCents")::bigint AS gross, SUM(o."subtotalCents")::bigint AS ticket_net
      FROM "Order" o JOIN "Event" e ON e.id = o."eventId"
      WHERE ${where}
      GROUP BY e.id, e.title, e."startsAt", e.timezone
      ORDER BY e."startsAt" DESC`,
  ]);
  const orders = totals?.orders ?? 0;
  const tickets = num(items?.tickets);
  const ticketNetCents = num(totals?.ticket_net);
  const grossCents = num(totals?.gross);
  const ticketsByEvent = new Map<string, number>();
  for (const t of byType) ticketsByEvent.set(t.event_id, (ticketsByEvent.get(t.event_id) ?? 0) + num(t.tickets));
  return {
    generatedAt: now,
    totals: {
      orders,
      tickets,
      grossCents,
      ticketNetCents,
      discountCents: num(totals?.discount),
      serviceFeeCents: num(totals?.service_fee),
      refundedOrders: totals?.refunded_orders ?? 0,
      refundedCents: num(totals?.refunded),
      /** Ticket médio: valor médio por pedido (total pago, com taxa de serviço). */
      averageOrderCents: orders ? Math.round(grossCents / orders) : 0,
      /** Preço médio efetivo por ingresso (líquido de desconto, sem taxa). */
      averageTicketCents: tickets ? Math.round(ticketNetCents / tickets) : 0,
    },
    byTicketType: byType.map((t) => ({
      ticketTypeId: t.ticket_type_id,
      name: t.name,
      kind: t.kind,
      eventId: t.event_id,
      eventTitle: t.event_title,
      listPriceCents: t.price_cents,
      tickets: num(t.tickets),
      netCents: num(t.net),
      discountCents: num(t.discount),
      refundedTickets: num(t.refunded_tickets),
    })),
    byEvent: byEvent.map((e) => ({
      eventId: e.event_id,
      title: e.title,
      startsAt: e.starts_at,
      timezone: e.timezone,
      orders: e.orders,
      tickets: ticketsByEvent.get(e.event_id) ?? 0,
      grossCents: num(e.gross),
      ticketNetCents: num(e.ticket_net),
    })),
  };
}

export const SALES_CSV_LIMIT = 50_000;

/**
 * Pedidos vendidos no período (mesmo critério de `salesReport`), para o CSV de vendas.
 * Sem dados pessoais do comprador: o papel FINANCE vê vendas, não participantes.
 */
export async function listSalesOrders(db: Db, actor: Actor, organizationId: string, f: SalesFilters) {
  await assertOrgPermission(db, actor, organizationId, "finance:read");
  await assertEventInOrg(db, organizationId, f.eventId);
  return db.order.findMany({
    where: {
      organizationId,
      status: { in: ["PAID", "REFUND_PENDING", "REFUNDED", "DISPUTED"] },
      paidAt: { not: null, ...(f.period.from ? { gte: f.period.from } : {}), ...(f.period.to ? { lt: f.period.to } : {}) },
      ...(f.eventId ? { eventId: f.eventId } : {}),
    },
    select: {
      publicCode: true,
      paidAt: true,
      status: true,
      subtotalCents: true,
      discountCents: true,
      serviceFeeCents: true,
      totalCents: true,
      commissionCents: true,
      utmSource: true,
      isSimulated: true,
      event: { select: { title: true } },
      couponCode: true,
      trackingLink: { select: { name: true } },
      items: { select: { ticketTypeName: true, quantity: true } },
      payments: { where: { paidAt: { not: null } }, select: { method: true } },
      refunds: { where: { status: { not: "REJECTED" } }, select: { amountCents: true } },
    },
    orderBy: { paidAt: "asc" },
    take: SALES_CSV_LIMIT,
  });
}

export const ORDER_LIST_PAGE_SIZE = 25;

export interface OrderListFilters extends SalesFilters {
  status?: OrderListStatus | null;
  method?: OrderListMethod | null;
  /** Código do pedido ou nome do comprador (parte, sem diferenciar maiúsculas). */
  q?: string | null;
  page?: number;
  pageSize?: number;
}

/**
 * Pedidos da organização, uma página por vez, para as listas do painel e de "Vendas e
 * repasses". Sempre restrito à organização (e o evento filtrado tem de ser dela); exige
 * `finance:read`, que todos os papéis com acesso a vendas têm junto de `attendees:read`
 * (o nome do comprador aparece na lista). O período vale pela data do pagamento e, sem
 * pagamento, pela data do pedido — a mesma data que a lista mostra.
 */
export async function listOrganizerOrders(db: Db, actor: Actor, organizationId: string, f: OrderListFilters) {
  await assertOrgPermission(db, actor, organizationId, "finance:read");
  await assertEventInOrg(db, organizationId, f.eventId);
  const pageSize = f.pageSize ?? ORDER_LIST_PAGE_SIZE;
  const q = f.q?.trim().slice(0, 100) ?? "";
  const text = { contains: q, mode: "insensitive" as const };
  const range = { ...(f.period.from ? { gte: f.period.from } : {}), ...(f.period.to ? { lt: f.period.to } : {}) };
  const statuses = f.status ? ORDER_LIST_STATUSES[f.status].statuses : DEFAULT_ORDER_STATUSES;
  const where: Prisma.OrderWhereInput = {
    organizationId,
    status: { in: [...statuses] },
    ...(f.eventId ? { eventId: f.eventId } : {}),
    ...(f.method ? { payments: { some: { method: ORDER_LIST_METHODS[f.method].method } } } : {}),
    AND: [
      f.period.from || f.period.to ? { OR: [{ paidAt: range }, { paidAt: null, createdAt: range }] } : {},
      q ? { OR: [{ publicCode: text }, { buyerName: text }] } : {},
    ],
  };
  const total = await db.order.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, Math.trunc(f.page ?? 1) || 1), pageCount);
  const rows = await db.order.findMany({
    where,
    select: {
      id: true,
      publicCode: true,
      buyerName: true,
      status: true,
      totalCents: true,
      commissionCents: true,
      paidAt: true,
      createdAt: true,
      isSimulated: true,
      event: { select: { title: true } },
      payments: { select: { method: true }, orderBy: { createdAt: "asc" } },
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * pageSize,
    take: pageSize,
  });
  return {
    total,
    page,
    pageCount,
    rows: rows.map(({ payments, ...o }) => ({ ...o, methods: [...new Set(payments.map((p) => p.method))] })),
  };
}

export function salesOrdersToCsv(
  rows: Awaited<ReturnType<typeof listSalesOrders>>,
  meta: { organization: string; period: string; event: string | null; generatedAt: Date; statusLabel: (s: string) => string },
): string {
  return toCsv(
    [
      ["Relatório de vendas", meta.organization],
      ["Período (data do pagamento)", meta.period],
      ["Evento", meta.event ?? "Todos"],
      ["Gerado em", formatDateTimeShort(meta.generatedAt)],
      [],
      ["Pedido", "Pago em", "Evento", "Situação", "Ingressos", "Tipos", "Ingressos líquido (R$)", "Desconto (R$)", "Taxa de serviço (R$)", "Total (R$)", "Comissão (R$)", "Reembolsado (R$)", "Pagamento", "Cupom", "Origem", "Simulado"],
      ...rows.map((o) => [
        o.publicCode,
        o.paidAt ? formatDateTimeShort(o.paidAt) : "",
        o.event.title,
        meta.statusLabel(o.status),
        o.items.reduce((s, i) => s + i.quantity, 0),
        o.items.map((i) => `${i.quantity}× ${i.ticketTypeName}`).join(" | "),
        centsBR(o.subtotalCents),
        centsBR(o.discountCents),
        centsBR(o.serviceFeeCents),
        centsBR(o.totalCents),
        centsBR(o.commissionCents),
        centsBR(o.refunds.reduce((sum, r) => sum + r.amountCents, 0)),
        [...new Set(o.payments.map((p) => p.method))].join(", "),
        o.couponCode ?? "",
        o.trackingLink?.name ?? o.utmSource ?? "",
        o.isSimulated ? "sim" : "",
      ]),
    ],
    ";",
  );
}
