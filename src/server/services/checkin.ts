import "server-only";
import { MANUAL_CHECKIN_REASONS, MANUAL_CHECKIN_REASON_LABELS } from "@/lib/manual-checkin";
import { seatLabelsFor } from "./seat-holds";
import type { CheckinResult, EventStatus, ManualCheckinReason, OfflineDivergence, TicketKind, TicketQrMode } from "@/generated/prisma/client";
import { CHECKIN_GRACE_MS, checkinNotYetOpen, checkinOpensAt, checkinWindowOpen, MAX_CHECKIN_OPENS_MINUTES } from "@/lib/event-lifecycle";
import { formatDateTimeShort } from "@/lib/datetime";
import { audit } from "../audit";
import { assertEventPermission, roleHas } from "../auth/permissions";
import { TX_OPTIONS, type Db, type Tx } from "../db";
import { resolveCheckinAccess, type Actor } from "../auth/permissions";
import { deriveWalletTotpKey, hashToken, qrTokenHash, safeEqual, totpCode } from "../crypto";
import { AppError, forbidden, notFound } from "../errors";
import { parseDynamicQrPayload, parseQrPayload, parseWalletQrPayload, qrStepFresh, verifyDynamicQrSignature, WALLET_TOTP_DIGITS } from "@/lib/qr-payload";
import { env } from "../env";
import { countAttempt } from "../rate-limit";
import { ticketPublicKey } from "./tickets";

export interface CheckinResponse {
  result: CheckinResult;
  message: string;
  // ticketKind permite à portaria exigir o documento da meia-entrada (HALF_PRICE).
  // Ausente, como o resto de `ticket`, em leituras de ingresso de outra organização.
  // transferred: o ingresso mudou de titular por transferência aceita (R6); holderName é
  // o titular atual. qrReplaced: o QR lido é o anterior a uma transferência (resultado
  // INVALID) — só informado para a mesma organização do evento.
  // simulated: ingresso de pedido com pagamento simulado (provedor de testes) — a portaria vê "TESTE".
  ticket?: { code: string; holderName: string | null; ticketTypeName: string; ticketKind: TicketKind; checkedInAt: Date | null; transferred: boolean; qrReplaced?: true; simulated?: boolean; seat?: string | null };
  /** Ausente com `skipCounters`: o leitor soma a própria entrada e busca o total à parte (checkinCounters). */
  counters?: { admitted: number; total: number };
  /** Portaria ainda fechada: quando abre (ISO). */
  opensAt?: string;
  /** Só em leitura offline sincronizada: o aparelho e o servidor discordaram. */
  divergence?: OfflineDivergence;
}

/** Motivo de um INVALID que a portaria precisa entender (o QR é do ingresso, mas não vale). */
type InvalidNote = "STALE" | "STATIC_REFUSED" | "WALLET_LOCKED";
const INVALID_NOTES: Record<InvalidNote, string> = {
  STALE: "QR EXPIRADO (print ou foto) — peça para abrir o ingresso no celular",
  STATIC_REFUSED: "QR FIXO (PDF, carteira ou print) não vale — peça para abrir o ingresso no celular",
  WALLET_LOCKED: "QR DA CARTEIRA BLOQUEADO (muitos códigos errados) — peça para abrir o ingresso no celular",
};

/**
 * Códigos errados do Google Wallet (EB3) por ingresso. O TOTP tem 8 dígitos e a leitura já
 * é limitada por operador (checkInAction), então adivinhar é inviável; este teto fecha a
 * força bruta distribuída entre operadores e aparelhos. Ao atingir o teto, o QR da carteira
 * daquele ingresso para de valer até a janela vencer (o QR do celular, EB2, continua) e a
 * trava vai para a auditoria, que vira alerta de segurança (security-alerts.ts).
 */
export const WALLET_TOTP_LIMIT = { max: 10, windowMs: 15 * 60_000 } as const;
export const WALLET_TOTP_LOCKED_AUDIT = "checkin.wallet_totp_locked";
const walletTotpKey = (code: string) => `checkin-wallet-totp:${code}`;

async function walletTotpLocked(tx: Tx, code: string, now: Date) {
  const bucket = await tx.rateLimitBucket.findUnique({ where: { key: hashToken(walletTotpKey(code)) } });
  return !!bucket && bucket.resetAt > now && bucket.count >= WALLET_TOTP_LIMIT.max;
}

async function recordWalletTotpFailure(tx: Tx, actor: Actor, ticket: { id: string; code: string; eventId: string; event: { organizationId: string } }) {
  const failures = await countAttempt(tx, walletTotpKey(ticket.code), WALLET_TOTP_LIMIT.windowMs);
  // Exatamente na falha que trava: uma vez por janela (o contador é atômico).
  if (failures !== WALLET_TOTP_LIMIT.max) return;
  await audit(tx, {
    actorUserId: actor.id,
    organizationId: ticket.event.organizationId,
    action: WALLET_TOTP_LOCKED_AUDIT,
    entityType: "IssuedTicket",
    entityId: ticket.id,
    metadata: { eventId: ticket.eventId, failures, windowMinutes: WALLET_TOTP_LIMIT.windowMs / 60_000 },
  });
}

/**
 * QR fixo (EB1) ainda aceito? Só fora de produção, para testes da transição
 * (QR_STATIC_ACCEPTED=true); o padrão é recusar. Em produção é sempre false: env() também
 * recusa subir com a variável ligada.
 */
// Lido a cada chamada (não do env() em cache): os testes ligam e desligam a transição.
export const staticQrAccepted = () =>
  process.env.NODE_ENV !== "production" && (process.env.QR_STATIC_ACCEPTED ?? (env().QR_STATIC_ACCEPTED ? "true" : "false")) === "true";

/**
 * QR fixo (EB1, o do PDF) vale na portaria DESTE evento? Só se o organizador escolheu o modo
 * STATIC no evento (ou na transição de testes acima). O padrão é DYNAMIC: só o QR que muda.
 */
export const eventAcceptsStaticQr = (event: { qrMode: TicketQrMode }) => event.qrMode === "STATIC" || staticQrAccepted();

const MESSAGES: Record<CheckinResult, string> = {
  ADMITTED: "Entrada liberada",
  DUPLICATE: "Ingresso JÁ UTILIZADO",
  WRONG_EVENT: "Ingresso de OUTRO evento",
  REVOKED: "Ingresso CANCELADO/REEMBOLSADO",
  INVALID: "QR code inválido",
  EVENT_NOT_ACTIVE: "Evento não está ativo para check-in",
};

async function counters(db: Db, eventId: string): Promise<{ admitted: number; total: number }> {
  const rows = await db.issuedTicket.groupBy({ by: ["status"], where: { eventId }, _count: { _all: true } });
  const of = (status: string) => rows.find((r) => r.status === status)?._count._all ?? 0;
  const admitted = of("CHECKED_IN");
  return { admitted, total: admitted + of("VALID") };
}

/**
 * Contadores da portaria (entradas / ingressos válidos). O leitor busca a cada poucos
 * segundos em vez de recontar o evento inteiro em toda leitura (M5 da auditoria de desempenho).
 */
export async function checkinCounters(db: Db, actor: Actor, eventId: string) {
  await resolveCheckinAccess(db, actor, eventId, { door: true });
  return counters(db, eventId);
}

// Travas na MESMA ordem do restante do app (cancellation/refunds/payments/orders):
// Event → Order → ingressos. FOR KEY SHARE não bloqueia outras leituras de check-in
// (nem UPDATEs que não mexem na chave), mas espera quem segura FOR UPDATE — ou seja,
// cancelamento, reembolso e chargeback — e impede que eles comecem no meio da leitura.
async function lockEventForCheckin(tx: Tx, eventId: string) {
  const rows = await tx.$queryRaw<{ status: EventStatus; startsAt: Date; endsAt: Date; checkinOpensMinutesBefore: number; timezone: string; organizationId: string; qrMode: TicketQrMode; manualCheckinByStaff: boolean }[]>`
    SELECT status, "startsAt", "endsAt", "checkinOpensMinutesBefore", timezone, "organizationId", "qrMode", "manualCheckinByStaff" FROM "Event" WHERE id = ${eventId} FOR KEY SHARE`;
  if (!rows[0]) throw notFound("Evento não encontrado.");
  const r = rows[0];
  return { ...r, startsAt: new Date(r.startsAt), endsAt: new Date(r.endsAt), checkinOpensMinutesBefore: Number(r.checkinOpensMinutesBefore) };
}

/**
 * Trava compartilhada da organização do evento, ANTES do evento. Mudanças de equipe
 * (papel, remoção, atribuição por evento) e de status da organização travam a mesma
 * linha em modo exclusivo: uma leitura nunca admite com uma permissão que já foi
 * retirada, e a retirada espera as leituras em curso. FOR SHARE não bloqueia outras
 * leituras. Ordem: Organization → Event (a mesma de quem trava os dois).
 */
async function lockOrganizationForCheckin(tx: Tx, eventId: string) {
  const event = await tx.event.findUnique({ where: { id: eventId }, select: { organizationId: true } });
  if (!event) throw forbidden();
  await tx.$queryRaw`SELECT id FROM "Organization" WHERE id = ${event.organizationId} FOR SHARE`;
}

async function lockOrderForCheckin(tx: Tx, orderId: string) {
  await tx.$queryRaw`SELECT status FROM "Order" WHERE id = ${orderId} FOR KEY SHARE`;
}

const ticketForView = { ticketType: { select: { name: true, kind: true } }, event: { select: { organizationId: true } }, order: { select: { isSimulated: true } } } as const;

async function wasTransferred(tx: Tx, ticketId: string) {
  return !!(await tx.ticketTransfer.findFirst({ where: { ticketId, status: "ACCEPTED" }, select: { id: true } }));
}

/**
 * QR anterior a uma transferência aceita deste evento (o aceite sobe a versão do token e
 * guarda o hash do antigo). Só para a portaria da organização do evento: devolve o
 * ingresso com o titular atual; de outra organização, nada.
 */
async function replacedByTransfer(tx: Tx, eventId: string, organizationId: string, parsed: { code: string; token: string }) {
  const transfer = await tx.ticketTransfer.findFirst({
    where: { eventId, status: "ACCEPTED", previousTokenHash: hashToken(parsed.token) },
    select: { ticket: { include: ticketForView } },
  });
  const t = transfer?.ticket;
  if (!t || t.code !== parsed.code || t.event.organizationId !== organizationId) return null;
  return t;
}

/**
 * Versão da chave que assinou o QR dinâmico: a atual ou uma anterior (QR de antes de uma
 * transferência). null = assinatura que nenhuma versão do ingresso produziu.
 */
async function signingVersion(ticket: { code: string; tokenVersion: number }, verify: (version: number) => Promise<boolean> | boolean): Promise<number | null> {
  for (let v = ticket.tokenVersion; v >= 0; v--) {
    if (await verify(v)) return v;
  }
  return null;
}

/**
 * QR rotativo lido na portaria: do celular (EB2, assinatura ECDSA) ou do Google Wallet (EB3,
 * TOTP). Os dois viram { código, passo, verificação por versão da chave }.
 */
function parseRotatingQr(raw: string): { code: string; step: number; wallet: boolean; verify: (version: number) => Promise<boolean> | boolean } | null {
  const phone = parseDynamicQrPayload(raw);
  if (phone) return { code: phone.code, step: phone.step, wallet: false, verify: (v) => verifyDynamicQrSignature(ticketPublicKey({ code: phone.code, tokenVersion: v }), phone.code, phone.step, phone.signature) };
  const wallet = parseWalletQrPayload(raw);
  if (wallet) return { code: wallet.code, step: wallet.step, wallet: true, verify: (v) => safeEqual(totpCode(deriveWalletTotpKey(wallet.code, v), wallet.step, WALLET_TOTP_DIGITS), wallet.totp) };
  return null;
}

/**
 * Validação 100% online e atômica: só uma leitura pode transicionar VALID → CHECKED_IN,
 * e a transição e o registro da leitura (TicketCheckin) são gravados na mesma transação.
 */
export async function checkInTicket(
  db: Db,
  actor: Actor,
  eventId: string,
  rawPayload: string,
  now = new Date(),
  // localResult (só offline): o que o aparelho mostrou na porta, enviado na sincronização.
  opts: { offline?: boolean; skipCounters?: boolean; localResult?: CheckinResult } = {},
): Promise<CheckinResponse> {
  const local = opts.offline ? opts.localResult : undefined;
  // Divergência entre o aparelho offline e o servidor, gravada junto com a leitura.
  let divergence: OfflineDivergence | undefined;

  const outcome = await db.$transaction(
    async (tx): Promise<{ result: CheckinResult; ticket?: CheckinResponse["ticket"]; opensAt?: Date; timezone?: string; note?: InvalidNote }> => {
      const record = (result: CheckinResult, ticketId: string | null, refusedButValid = false) => {
        divergence = refusedButValid ? "REFUSED_BUT_VALID" : local === "ADMITTED" && result !== "ADMITTED" ? "ADMITTED_BUT_REJECTED" : undefined;
        return tx.ticketCheckin.create({
          data: { eventId, ticketId, scannedById: actor.id, result, scannedAt: now, offline: opts.offline === true, offlineLocalResult: local ?? null, divergence: divergence ?? null },
        });
      };

      // 0. Permissão conferida sob a trava da organização, na mesma transação da entrada.
      await lockOrganizationForCheckin(tx, eventId);
      await resolveCheckinAccess(tx, actor, eventId, { door: true });

      // 1. Evento (trava compartilhada) e janela de check-in.
      const event = await lockEventForCheckin(tx, eventId);
      // Pelo relógio: encerrado comercialmente (com ou sem o job) ainda aceita entrada
      // por 12 h; depois disso, fecha mesmo que o status no banco siga PUBLISHED.
      if (!checkinWindowOpen(event, now)) {
        await record("EVENT_NOT_ACTIVE", null);
        // Antes da abertura configurada pelo organizador: diz quando abre.
        return checkinNotYetOpen(event, now) ? { result: "EVENT_NOT_ACTIVE", opensAt: checkinOpensAt(event), timezone: event.timezone } : { result: "EVENT_NOT_ACTIVE" };
      }

      // 2. QR → ingresso. Dinâmico (EB2): pelo código, com a assinatura conferida pela chave
      // pública da versão atual e o passo dentro da tolerância. Fixo (EB1): só na transição.
      const dynamic = parseRotatingQr(rawPayload);
      // Ingresso do QR dinâmico, buscado uma vez só: a mesma linha segue para a entrada (antes
      // era buscada de novo). Uma troca do QR no meio da leitura continua barrada pelo token
      // no WHERE da transição, como no QR fixo.
      const found = dynamic ? await tx.issuedTicket.findUnique({ where: { code: dynamic.code }, include: ticketForView }) : null;
      if (dynamic) {
        if (found && dynamic.wallet && (await walletTotpLocked(tx, found.code, now))) {
          // Travado vale até para o código certo: senão a força bruta só esperaria acertar.
          await record("INVALID", found.eventId === eventId ? found.id : null);
          return { result: "INVALID", note: "WALLET_LOCKED" };
        }
        const signedBy = found ? await signingVersion(found, dynamic.verify) : null;
        if (!found || signedBy === null) {
          // Só conta para a trava a leitura feita na portaria do próprio evento: senão a equipe
          // de outro evento (qualquer organizador) travaria o QR da carteira de ingressos alheios.
          if (found && dynamic.wallet && found.eventId === eventId) await recordWalletTotpFailure(tx, actor, found);
          await record("INVALID", null);
          return { result: "INVALID" };
        }
        if (signedBy !== found.tokenVersion) {
          // Assinado com a chave anterior a uma transferência: o QR foi substituído.
          const same = found.event.organizationId === event.organizationId && found.eventId === eventId;
          await record("INVALID", same ? found.id : null);
          if (!same) return { result: "INVALID" };
          return { result: "INVALID", ticket: { code: found.code, holderName: found.holderName, ticketTypeName: found.ticketType.name, ticketKind: found.ticketType.kind, checkedInAt: found.checkedInAt, transferred: true, qrReplaced: true } };
        }
        if (!qrStepFresh(dynamic.step, now.getTime())) {
          // Assinatura certa, mas de outro momento: print, foto ou vídeo do QR.
          await record("INVALID", found.eventId === eventId ? found.id : null);
          return { result: "INVALID", note: "STALE" };
        }
      }
      const parsed = dynamic ? null : parseQrPayload(rawPayload);
      if (parsed && !eventAcceptsStaticQr(event)) {
        await record("INVALID", null);
        return { result: "INVALID", note: "STATIC_REFUSED" };
      }
      const ticket = dynamic
        ? found
        : parsed
          ? await tx.issuedTicket.findUnique({ where: { validationTokenHash: qrTokenHash(parsed.token) }, include: ticketForView })
          : null;
      if (!ticket || (!dynamic && ticket.code !== parsed?.code)) {
        // QR antigo de ingresso transferido: continua INVALID, mas a portaria do
        // organizador vê que foi substituído e quem é o titular atual.
        const replaced = parsed && !ticket ? await replacedByTransfer(tx, eventId, event.organizationId, parsed) : null;
        await record("INVALID", replaced?.id ?? null);
        if (!replaced) return { result: "INVALID" };
        return {
          result: "INVALID",
          ticket: { code: replaced.code, holderName: replaced.holderName, ticketTypeName: replaced.ticketType.name, ticketKind: replaced.ticketType.kind, checkedInAt: replaced.checkedInAt, transferred: true, qrReplaced: true },
        };
      }
      // Só consultado quando o ingresso vai aparecer na tela (mesma organização).
      const transferred = ticket.event.organizationId === event.organizationId ? await wasTransferred(tx, ticket.id) : false;
      // Lugar marcado: o assento aparece para a portaria (só do ingresso deste evento).
      const seat = ticket.eventId === eventId ? ((await seatLabelsFor(tx, [ticket])).get(`${ticket.orderItemId}:${ticket.sequence}`) ?? null) : null;
      const view = (checkedInAt: Date | null) => ({ code: ticket.code, holderName: ticket.holderName, ticketTypeName: ticket.ticketType.name, ticketKind: ticket.ticketType.kind, checkedInAt, transferred, simulated: ticket.order.isSimulated, seat });

      if (ticket.eventId !== eventId) {
        // Ingresso de outra organização: a leitura não é vinculada ao ingresso nem revela
        // o titular (o histórico desta organização não pode expor dados de compradores alheios).
        if (ticket.event.organizationId !== event.organizationId) {
          await record("WRONG_EVENT", null);
          return { result: "WRONG_EVENT" };
        }
        await record("WRONG_EVENT", ticket.id);
        return { result: "WRONG_EVENT", ticket: view(null) };
      }

      // 3. Pedido (trava compartilhada, mesma ordem de reembolso/chargeback).
      await lockOrderForCheckin(tx, ticket.orderId);

      // 4. Transição condicional VALID → CHECKED_IN.
      if (ticket.status === "REVOKED") {
        await record("REVOKED", ticket.id);
        return { result: "REVOKED", ticket: view(null) };
      }
      // Recusado na porta sem internet: a pessoa não entrou, então a sincronização não dá
      // entrada agora (senão o ingresso viraria "JÁ UTILIZADO" quando ela voltar). Registra a
      // recusa que aconteceu e marca a divergência para o organizador conferir.
      if (local && local !== "ADMITTED" && ticket.status === "VALID") {
        await record(local, ticket.id, true);
        return { result: local, ticket: view(null) };
      }
      // O token entra no WHERE: se uma transferência aceita trocou o QR depois da busca
      // acima, o QR antigo não admite (defesa extra; o aceite já espera a trava do evento).
      const { count } = await tx.issuedTicket.updateMany({
        where: { id: ticket.id, status: "VALID", validationTokenHash: ticket.validationTokenHash },
        // Usado: o QR não volta a ser exibido, então o token antigo (versão 0) sai do banco.
        data: { status: "CHECKED_IN", checkedInAt: now, legacyValidationToken: null },
      });
      if (count === 1) {
        await record("ADMITTED", ticket.id);
        return { result: "ADMITTED", ticket: view(now) };
      }
      const current = await tx.issuedTicket.findUniqueOrThrow({ where: { id: ticket.id } });
      if (current.validationTokenHash !== ticket.validationTokenHash) {
        await record("INVALID", null);
        return { result: "INVALID" };
      }
      const result: CheckinResult = current.status === "REVOKED" ? "REVOKED" : "DUPLICATE";
      await record(result, ticket.id);
      return { result, ticket: view(current.checkedInAt) };
    },
    { ...TX_OPTIONS, isolationLevel: "ReadCommitted" },
  );

  // Contadores fora da transação, após o commit.
  const message =
    divergence === "REFUSED_BUT_VALID"
      ? "Recusado sem internet, mas o ingresso é válido: continua sem entrada"
      : outcome.ticket?.qrReplaced
        ? "QR SUBSTITUÍDO — ingresso transferido"
        : outcome.note
          ? INVALID_NOTES[outcome.note]
          : outcome.opensAt
          ? `Check-in ainda não abriu: abre ${formatDateTimeShort(outcome.opensAt, outcome.timezone)}`
          : MESSAGES[outcome.result];
  return {
    result: outcome.result,
    message,
    ticket: outcome.ticket,
    divergence,
    ...(outcome.opensAt ? { opensAt: outcome.opensAt.toISOString() } : {}),
    ...(opts.skipCounters ? {} : { counters: await counters(db, eventId) }),
  };
}

// ---------------------------------------------------------------------------
// Entrada sem QR (busca por nome, documento conferido pela equipe)
// ---------------------------------------------------------------------------

export { MANUAL_CHECKIN_REASONS, MANUAL_CHECKIN_REASON_LABELS };
export const MANUAL_SEARCH_MIN = 3;
export const MANUAL_SEARCH_LIMIT = 10;
const MANUAL_CHECKIN_AUDIT = "checkin.manual_admitted";

/**
 * Quem pode dar entrada sem QR: dono, administrador e gerente de evento (quem vê o histórico
 * completo); a equipe de portaria só se o organizador liberou neste evento. Sem o QR, a
 * equipe pode liberar qualquer nome da lista, por isso a liberação é por evento.
 */
async function assertManualCheckinAccess(client: Db | Tx, actor: Actor, eventId: string, staffAllowed?: boolean) {
  const { canSeeAllHistory } = await resolveCheckinAccess(client, actor, eventId, { door: true });
  if (canSeeAllHistory) return;
  const allowed = staffAllowed ?? (await client.event.findUnique({ where: { id: eventId }, select: { manualCheckinByStaff: true } }))?.manualCheckinByStaff;
  if (!allowed) throw new AppError("FORBIDDEN", "A entrada sem QR não foi liberada para a equipe de portaria neste evento.");
}

export interface ManualCheckinMatch {
  code: string;
  holderName: string | null;
  /** E-mail parcialmente oculto, só para diferenciar homônimos. */
  emailHint: string | null;
  ticketTypeName: string;
  ticketKind: TicketKind;
  seat: string | null;
  status: "VALID" | "CHECKED_IN" | "REVOKED";
  checkedInAt: Date | null;
  simulated: boolean;
}

/** "maria.silva@gmail.com" → "ma•••@gmail.com". */
export function maskEmail(email: string | null | undefined): string | null {
  if (!email) return null;
  const [user, domain] = email.split("@");
  if (!domain) return null;
  return `${user.slice(0, 2)}•••@${domain}`;
}

/**
 * Busca para a entrada sem QR: só ingressos DESTE evento, por nome do titular, e-mail,
 * código do ingresso ou do pedido. No mínimo 3 caracteres e no máximo 10 resultados, com
 * dados mínimos (e-mail oculto). Só com internet: a lista offline não leva nomes.
 */
export async function searchManualCheckin(db: Db, actor: Actor, eventId: string, rawQuery: unknown): Promise<ManualCheckinMatch[]> {
  await assertManualCheckinAccess(db, actor, eventId);
  const q = typeof rawQuery === "string" ? rawQuery.trim().slice(0, 80) : "";
  // Conta só letras e números: "%%%" ou "___" não podem virar um curinga que lista o evento.
  if (q.replace(/[^\p{L}\p{N}]/gu, "").length < MANUAL_SEARCH_MIN) throw new AppError("VALIDATION", `Digite pelo menos ${MANUAL_SEARCH_MIN} letras do nome, o e-mail ou o código.`);
  const upper = q.toUpperCase();
  // O `contains` do Prisma não escapa os curingas do LIKE: "%" e "_" viram texto literal aqui.
  const literal = q.replace(/[\\%_]/g, (c) => `\\${c}`);
  const rows = await db.issuedTicket.findMany({
    where: {
      eventId,
      OR: [
        { holderName: { contains: literal, mode: "insensitive" } },
        { holderEmail: { contains: literal, mode: "insensitive" } },
        { code: upper },
        { order: { publicCode: upper } },
      ],
    },
    orderBy: [{ holderName: "asc" }, { code: "asc" }],
    take: MANUAL_SEARCH_LIMIT,
    select: {
      code: true,
      holderName: true,
      holderEmail: true,
      status: true,
      checkedInAt: true,
      orderItemId: true,
      sequence: true,
      ticketType: { select: { name: true, kind: true } },
      order: { select: { isSimulated: true } },
    },
  });
  const seats = await seatLabelsFor(db, rows);
  return rows.map((t) => ({
    code: t.code,
    holderName: t.holderName,
    emailHint: maskEmail(t.holderEmail),
    ticketTypeName: t.ticketType.name,
    ticketKind: t.ticketType.kind,
    seat: seats.get(`${t.orderItemId}:${t.sequence}`) ?? null,
    status: t.status,
    checkedInAt: t.checkedInAt,
    simulated: t.order.isSimulated,
  }));
}

/**
 * Entrada sem QR: mesma transação, travas e transição condicional VALID → CHECKED_IN da
 * leitura do QR, então uma leitura e uma entrada manual simultâneas nunca liberam duas
 * vezes. A leitura fica registrada como MANUAL, com o motivo e quem liberou.
 */
export async function manualCheckIn(
  db: Db,
  actor: Actor,
  eventId: string,
  input: { code: unknown; reason: unknown; documentChecked: unknown },
  now = new Date(),
): Promise<CheckinResponse> {
  const code = typeof input.code === "string" ? input.code.trim().toUpperCase().slice(0, 40) : "";
  const reason = MANUAL_CHECKIN_REASONS.includes(input.reason as ManualCheckinReason) ? (input.reason as ManualCheckinReason) : null;
  if (!code) throw new AppError("VALIDATION", "Escolha o ingresso na busca.");
  if (!reason) throw new AppError("VALIDATION", "Escolha o motivo da entrada sem QR.");
  if (input.documentChecked !== true) throw new AppError("VALIDATION", "Confira um documento com foto do titular antes de liberar.");

  const outcome = await db.$transaction(
    async (tx): Promise<{ result: CheckinResult; ticket?: CheckinResponse["ticket"]; opensAt?: Date; timezone?: string }> => {
      const record = (result: CheckinResult, ticketId: string | null) =>
        tx.ticketCheckin.create({ data: { eventId, ticketId, scannedById: actor.id, result, scannedAt: now, method: "MANUAL", manualReason: reason } });

      await lockOrganizationForCheckin(tx, eventId);
      const event = await lockEventForCheckin(tx, eventId);
      await assertManualCheckinAccess(tx, actor, eventId, event.manualCheckinByStaff);
      if (!checkinWindowOpen(event, now)) {
        await record("EVENT_NOT_ACTIVE", null);
        return checkinNotYetOpen(event, now) ? { result: "EVENT_NOT_ACTIVE", opensAt: checkinOpensAt(event), timezone: event.timezone } : { result: "EVENT_NOT_ACTIVE" };
      }

      // Só ingressos deste evento: a busca não alcança outros eventos nem outras organizações.
      const ticket = await tx.issuedTicket.findFirst({ where: { code, eventId }, include: ticketForView });
      if (!ticket) {
        await record("INVALID", null);
        return { result: "INVALID" };
      }
      const transferred = await wasTransferred(tx, ticket.id);
      const seat = (await seatLabelsFor(tx, [ticket])).get(`${ticket.orderItemId}:${ticket.sequence}`) ?? null;
      const view = (checkedInAt: Date | null) => ({ code: ticket.code, holderName: ticket.holderName, ticketTypeName: ticket.ticketType.name, ticketKind: ticket.ticketType.kind, checkedInAt, transferred, simulated: ticket.order.isSimulated, seat });

      await lockOrderForCheckin(tx, ticket.orderId);
      if (ticket.status === "REVOKED") {
        await record("REVOKED", ticket.id);
        return { result: "REVOKED", ticket: view(null) };
      }
      const { count } = await tx.issuedTicket.updateMany({
        where: { id: ticket.id, status: "VALID" },
        data: { status: "CHECKED_IN", checkedInAt: now, legacyValidationToken: null },
      });
      if (count === 1) {
        await record("ADMITTED", ticket.id);
        await audit(tx, {
          actorUserId: actor.id,
          organizationId: event.organizationId,
          action: MANUAL_CHECKIN_AUDIT,
          entityType: "IssuedTicket",
          entityId: ticket.id,
          metadata: { eventId, reason },
        });
        return { result: "ADMITTED", ticket: view(now) };
      }
      const current = await tx.issuedTicket.findUniqueOrThrow({ where: { id: ticket.id } });
      const result: CheckinResult = current.status === "REVOKED" ? "REVOKED" : "DUPLICATE";
      await record(result, ticket.id);
      return { result, ticket: view(current.checkedInAt) };
    },
    { ...TX_OPTIONS, isolationLevel: "ReadCommitted" },
  );

  const message =
    outcome.result === "ADMITTED"
      ? "Entrada liberada sem QR"
      : outcome.result === "INVALID"
        ? "Ingresso não encontrado neste evento"
        : outcome.opensAt
          ? `Check-in ainda não abriu: abre ${formatDateTimeShort(outcome.opensAt, outcome.timezone)}`
          : MESSAGES[outcome.result];
  return { result: outcome.result, message, ticket: outcome.ticket, ...(outcome.opensAt ? { opensAt: outcome.opensAt.toISOString() } : {}) };
}

// ---------------------------------------------------------------------------
// Check-in offline
// ---------------------------------------------------------------------------

/** Validade da lista baixada: depois disso o aparelho não valida offline (precisa baixar de novo). */
export const OFFLINE_PACKAGE_TTL_MS = 12 * 3600_000;
/**
 * Ingressos por página da lista offline (~330 bytes cada no JSON: ~650 KB por página).
 * A resposta inteira de um evento grande passava do limite de 4,5 MB das Functions da
 * Vercel a partir de ~13 mil ingressos; o leitor baixa as páginas e só guarda a lista
 * completa.
 */
export const OFFLINE_PAGE_SIZE = 2000;
/** Leituras por sincronização. */
export const OFFLINE_SYNC_MAX = 500;
/** Hora informada pelo aparelho: aceita até 24 h no passado; fora disso vale a hora do servidor. */
const OFFLINE_MAX_AGE_MS = 24 * 3600_000;
/** Folga para o relógio do aparelho um pouco atrás do servidor na hora do download. */
const OFFLINE_CLOCK_SKEW_MS = 5 * 60_000;
/** Auditoria do download da lista: a sincronização só aceita a hora do aparelho dentro de uma delas. */
const OFFLINE_PACKAGE_AUDIT = "checkin.offline_package_downloaded";

/** SHA-256 (hex) do token do QR: é o que a lista offline guarda, nunca o token (o mesmo hash do banco). */
export const offlineTokenHash = qrTokenHash;

export interface OfflinePackage {
  eventId: string;
  generatedAt: string;
  validUntil: string;
  /** Abertura da portaria (ISO): antes disso o aparelho também recusa. Ausente em listas antigas. */
  opensAt?: string;
  /** Aceita o QR fixo (EB1)? Ausente/false: só o QR dinâmico (EB2). */
  staticAccepted?: boolean;
  /**
   * `h`: hash do token fixo (identifica o ingresso na lista e no "já liberado" do aparelho).
   * `k`: chave PÚBLICA do QR dinâmico (confere a assinatura; não permite gerar QR).
   */
  tickets: OfflineTicket[];
}

export interface OfflineTicket {
  h: string;
  k?: { x: string; y: string };
  code: string;
  status: "VALID" | "CHECKED_IN" | "REVOKED";
  holderName: string | null;
  ticketTypeName: string;
  ticketKind: TicketKind;
  sim?: boolean;
}

/** Primeira página: cabeçalho da lista + ingressos; `nextCursor` pede a próxima página. */
export type OfflinePackageStart = OfflinePackage & { nextCursor: string | null };

export interface OfflinePackagePage {
  tickets: OfflineTicket[];
  nextCursor: string | null;
}

/** Evento com portaria aberta (ou abrindo dentro da validade da lista): senão, não há lista. */
async function offlineEventOpensAt(db: Db, eventId: string, now: Date): Promise<{ opensAt: Date; staticAccepted: boolean }> {
  const event = await db.event.findUnique({ where: { id: eventId }, select: { status: true, startsAt: true, endsAt: true, checkinOpensMinutesBefore: true, timezone: true, qrMode: true } });
  // A lista pode ser baixada antes da abertura (preparação dos aparelhos), desde que a
  // portaria abra dentro da validade dela; o aparelho só libera a partir da abertura.
  const opensAt = event ? checkinOpensAt(event) : null;
  const usable = event && (checkinWindowOpen(event, now) || (checkinNotYetOpen(event, now) && opensAt!.getTime() - now.getTime() < OFFLINE_PACKAGE_TTL_MS));
  if (!event || !usable) {
    const when = event && opensAt && checkinNotYetOpen(event, now) ? ` A portaria abre ${formatDateTimeShort(opensAt, event.timezone)}; baixe a lista nas 12 horas anteriores.` : "";
    throw new AppError("INVALID_STATE", `O check-in deste evento não está aberto: não há lista para baixar.${when}`);
  }
  return { opensAt: opensAt!, staticAccepted: eventAcceptsStaticQr(event) };
}

/** Uma página de ingressos do evento, em ordem de id; `cursor` = último id da página anterior. */
async function offlineTicketPage(db: Db, eventId: string, cursor: string | null, size: number): Promise<OfflinePackagePage> {
  const rows = await db.issuedTicket.findMany({
    where: { eventId, ...(cursor ? { id: { gt: cursor } } : {}) },
    orderBy: { id: "asc" },
    take: size + 1,
    select: { id: true, code: true, tokenVersion: true, validationTokenHash: true, status: true, holderName: true, ticketType: { select: { name: true, kind: true } }, order: { select: { isSimulated: true } } },
  });
  const page = rows.slice(0, size);
  return {
    nextCursor: rows.length > size ? page[page.length - 1].id : null,
    tickets: page.map((t) => ({
      h: t.validationTokenHash,
      // Só ingressos que ainda podem entrar precisam da chave (os demais são recusados pela situação).
      ...(t.status === "VALID" ? { k: ticketPublicKey(t) } : {}),
      code: t.code,
      status: t.status,
      holderName: t.holderName,
      ticketTypeName: t.ticketType.name,
      ticketKind: t.ticketType.kind,
      ...(t.order.isSimulated ? { sim: true } : {}),
    })),
  };
}

/**
 * Lista para validar sem internet: só o hash do token de cada ingresso do evento (o QR
 * não pode ser recriado a partir dela), a situação no momento do download e o que a
 * portaria já vê online (titular e tipo). Mesmas permissões do leitor. Devolve a primeira
 * página (OFFLINE_PAGE_SIZE ingressos); o resto vem por `checkinOfflinePackagePage`.
 */
export async function checkinOfflinePackage(db: Db, actor: Actor, eventId: string, now = new Date(), pageSize = OFFLINE_PAGE_SIZE): Promise<OfflinePackageStart> {
  await resolveCheckinAccess(db, actor, eventId, { door: true });
  const { opensAt, staticAccepted } = await offlineEventOpensAt(db, eventId, now);
  const [first, total] = await Promise.all([offlineTicketPage(db, eventId, null, pageSize), db.issuedTicket.count({ where: { eventId } })]);
  const validUntil = new Date(now.getTime() + OFFLINE_PACKAGE_TTL_MS);
  // Quem baixou e quando: na sincronização, a hora informada pelo aparelho só vale se
  // cair na validade de uma lista que esta pessoa baixou (sem lista não há leitura offline).
  // Uma vez por download (as páginas seguintes não registram).
  await audit(db, {
    actorUserId: actor.id,
    action: OFFLINE_PACKAGE_AUDIT,
    entityType: "Event",
    entityId: eventId,
    metadata: { generatedAt: now.toISOString(), validUntil: validUntil.toISOString(), tickets: total },
  });
  return {
    eventId,
    generatedAt: now.toISOString(),
    validUntil: validUntil.toISOString(),
    opensAt: opensAt.toISOString(),
    staticAccepted,
    tickets: first.tickets,
    nextCursor: first.nextCursor,
  };
}

/**
 * Páginas seguintes da lista offline (`cursor` = `nextCursor` da anterior). Mesmas
 * permissões e mesma janela da primeira página. Ingresso emitido ou alterado durante o
 * download é tratado como depois dele: a sincronização decide no servidor.
 */
export async function checkinOfflinePackagePage(db: Db, actor: Actor, eventId: string, cursor: unknown, now = new Date(), pageSize = OFFLINE_PAGE_SIZE): Promise<OfflinePackagePage> {
  if (typeof cursor !== "string" || !cursor || cursor.length > 64) throw new AppError("VALIDATION", "Página da lista inválida.");
  await resolveCheckinAccess(db, actor, eventId, { door: true });
  await offlineEventOpensAt(db, eventId, now);
  return offlineTicketPage(db, eventId, cursor, pageSize);
}

export interface OfflineEntry {
  payload: string;
  scannedAt: string;
  /** O que o aparelho mostrou na hora (sem internet). */
  localResult: CheckinResult;
}

export interface OfflineSyncItem {
  payload: string;
  localResult: CheckinResult;
  result: CheckinResult;
  message: string;
  /** O aparelho liberou, mas o servidor não admitiu (ex.: já tinha entrado por outro aparelho). */
  conflict: boolean;
  /** Qualquer discordância entre aparelho e servidor (inclui a recusa de um ingresso válido). */
  divergence?: OfflineDivergence;
  code?: string;
  holderName?: string | null;
}

/**
 * Envia as leituras feitas sem internet, na ordem, pelo MESMO checkInTicket atômico do
 * check-in online: o servidor decide. Um ingresso liberado em dois aparelhos offline só
 * conta uma entrada; a outra volta como conflito para a portaria conferir.
 */
export async function syncOfflineCheckins(db: Db, actor: Actor, eventId: string, raw: unknown, now = new Date()): Promise<{ items: OfflineSyncItem[]; counters: { admitted: number; total: number } }> {
  await resolveCheckinAccess(db, actor, eventId, { door: true });
  if (!Array.isArray(raw) || raw.length === 0) throw new AppError("VALIDATION", "Nenhuma leitura para sincronizar.");
  if (raw.length > OFFLINE_SYNC_MAX) throw new AppError("VALIDATION", `Envie no máximo ${OFFLINE_SYNC_MAX} leituras por vez.`);
  const results = new Set<string>(Object.keys(MESSAGES));
  const items: OfflineSyncItem[] = [];
  const windows = await offlinePackageWindows(db, actor.id, eventId, now);
  for (const e of raw as Partial<OfflineEntry>[]) {
    const payload = typeof e?.payload === "string" ? e.payload.slice(0, 200) : "";
    const localResult = (typeof e?.localResult === "string" && results.has(e.localResult) ? e.localResult : "INVALID") as CheckinResult;
    const t = typeof e?.scannedAt === "string" ? new Date(e.scannedAt) : new Date(NaN);
    // A hora do aparelho vira o "agora" da validação (inclusive a frescura do QR dinâmico),
    // então só vale dentro da validade de uma lista que esta pessoa baixou; senão, a do servidor.
    const ms = t.getTime();
    const plausible = Number.isFinite(ms) && ms <= now.getTime() && now.getTime() - ms <= OFFLINE_MAX_AGE_MS;
    const at = plausible && windows.some((w) => ms >= w.from - OFFLINE_CLOCK_SKEW_MS && ms <= w.until) ? t : now;
    const r = await checkInTicket(db, actor, eventId, payload, at, { offline: true, skipCounters: true, localResult });
    items.push({ payload, localResult, result: r.result, message: r.message, conflict: r.divergence === "ADMITTED_BUT_REJECTED", divergence: r.divergence, code: r.ticket?.code, holderName: r.ticket?.holderName });
  }
  return { items, counters: await counters(db, eventId) };
}

/** Validades das listas offline que esta pessoa baixou para o evento (a partir da auditoria). */
async function offlinePackageWindows(db: Db, actorId: string, eventId: string, now: Date): Promise<{ from: number; until: number }[]> {
  const rows = await db.auditLog.findMany({
    where: { actorUserId: actorId, action: OFFLINE_PACKAGE_AUDIT, entityType: "Event", entityId: eventId, createdAt: { gte: new Date(now.getTime() - OFFLINE_MAX_AGE_MS - OFFLINE_PACKAGE_TTL_MS) } },
    select: { metadata: true },
  });
  return rows.flatMap(({ metadata }) => {
    const m = (metadata ?? {}) as { generatedAt?: unknown; validUntil?: unknown };
    const from = typeof m.generatedAt === "string" ? Date.parse(m.generatedAt) : NaN;
    const until = typeof m.validUntil === "string" ? Date.parse(m.validUntil) : NaN;
    return Number.isFinite(from) && Number.isFinite(until) ? [{ from, until }] : [];
  });
}

/** Últimas leituras, na tela do leitor. O histórico completo é `checkinHistoryReport`. */
export async function checkinHistory(db: Db, actor: Actor, eventId: string, limit = 50) {
  const { canSeeAllHistory } = await resolveCheckinAccess(db, actor, eventId, { door: true });
  return db.ticketCheckin.findMany({
    where: { eventId, ...(canSeeAllHistory ? {} : { scannedById: actor.id }) },
    include: { ticket: { select: { code: true, holderName: true } }, scannedBy: { select: { name: true } } },
    orderBy: { scannedAt: "desc" },
    take: limit,
  });
}

export interface OfflineDivergenceRow {
  id: string;
  scannedAt: Date;
  divergence: OfflineDivergence;
  localResult: CheckinResult | null;
  result: CheckinResult;
  scannedBy: string;
  ticket: { code: string; holderName: string | null; status: "VALID" | "CHECKED_IN" | "REVOKED"; checkedInAt: Date | null } | null;
}

/**
 * Leituras offline em que o aparelho e o servidor discordaram, para o organizador conferir
 * (mais recentes primeiro, 50 por página). Só para quem vê o histórico completo do check-in do evento.
 */
export async function listOfflineDivergences(
  db: Db,
  actor: Actor,
  eventId: string,
  opts: { page?: number; pageSize?: number } = {},
): Promise<{ rows: OfflineDivergenceRow[]; total: number; admittedButRejected: number; page: number; pageCount: number }> {
  const { canSeeAllHistory } = await resolveCheckinAccess(db, actor, eventId);
  if (!canSeeAllHistory) throw forbidden();
  const pageSize = opts.pageSize ?? 50;
  const where = { eventId, divergence: { not: null } } as const;
  const [total, admittedButRejected] = await Promise.all([
    db.ticketCheckin.count({ where }),
    db.ticketCheckin.count({ where: { eventId, divergence: "ADMITTED_BUT_REJECTED" } }),
  ]);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, Math.floor(opts.page ?? 1) || 1), pageCount);
  const rows = await db.ticketCheckin.findMany({
    where,
    select: {
      id: true,
      scannedAt: true,
      divergence: true,
      offlineLocalResult: true,
      result: true,
      scannedBy: { select: { name: true } },
      ticket: { select: { code: true, holderName: true, status: true, checkedInAt: true } },
    },
    orderBy: [{ scannedAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * pageSize,
    take: pageSize,
  });
  return {
    rows: rows.map((r) => ({ id: r.id, scannedAt: r.scannedAt, divergence: r.divergence!, localResult: r.offlineLocalResult, result: r.result, scannedBy: r.scannedBy.name, ticket: r.ticket })),
    total,
    admittedButRejected,
    page,
    pageCount,
  };
}

// ---------------------------------------------------------------------------
// Configuração da portaria e histórico completo
// ---------------------------------------------------------------------------

/**
 * Eventos da lista /check-in (até 12 h após o término): todos os da organização para
 * quem vê o histórico completo (dono, admin, gestor de eventos); para a equipe de
 * portaria, só os atribuídos e enquanto o papel ainda permitir ler QR — as mesmas
 * regras de resolveCheckinAccess.
 */
export async function listCheckinEvents(db: Db, userId: string, now = new Date()) {
  const memberships = await db.organizationMember.findMany({ where: { userId } });
  const fullAccessOrgs = memberships.filter((m) => roleHas(m.role, "checkin:history")).map((m) => m.organizationId);
  const scanOrgs = memberships.filter((m) => roleHas(m.role, "checkin:scan")).map((m) => m.organizationId);
  return db.event.findMany({
    where: {
      status: { in: ["PUBLISHED", "COMPLETED"] },
      endsAt: { gt: new Date(now.getTime() - CHECKIN_GRACE_MS) },
      OR: [{ organizationId: { in: fullAccessOrgs } }, { organizationId: { in: scanOrgs }, staffAssignments: { some: { userId } } }],
    },
    orderBy: { startsAt: "asc" },
    include: { organization: { select: { name: true } } },
  });
}

/** Quantos minutos antes do início a portaria abre (quem edita o evento). */
export async function setCheckinOpening(db: Db, actor: Actor, eventId: string, minutes: number) {
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > MAX_CHECKIN_OPENS_MINUTES)
    throw new AppError("VALIDATION", "Escolha uma abertura entre o horário do início e 7 dias antes.");
  return db.$transaction(async (tx) => {
    await assertEventPermission(tx, actor, eventId, "event:write");
    const [row] = await tx.$queryRaw<{ checkinOpensMinutesBefore: number; organizationId: string }[]>`
      SELECT "checkinOpensMinutesBefore", "organizationId" FROM "Event" WHERE id = ${eventId} FOR NO KEY UPDATE`;
    if (!row) throw notFound("Evento não encontrado.");
    const previous = Number(row.checkinOpensMinutesBefore);
    if (previous === minutes) return { minutes };
    await tx.event.update({ where: { id: eventId }, data: { checkinOpensMinutesBefore: minutes } });
    await audit(tx, {
      actorUserId: actor.id,
      organizationId: row.organizationId,
      action: "event.checkin_opening",
      entityType: "Event",
      entityId: eventId,
      metadata: { minutes, previous },
    });
    return { minutes };
  });
}

export const CHECKIN_RESULTS: readonly CheckinResult[] = ["ADMITTED", "DUPLICATE", "WRONG_EVENT", "REVOKED", "INVALID", "EVENT_NOT_ACTIVE"];

export interface CheckinHistoryFilters {
  result?: CheckinResult;
  offline?: boolean;
  /** Só as entradas sem QR (busca por nome na portaria). */
  manual?: boolean;
}

/** Filtros da URL (`resultado`, `origem` = online/offline/manual); valores desconhecidos são ignorados. */
export function parseCheckinHistoryFilters(sp: Record<string, string | null | undefined>): CheckinHistoryFilters {
  const result = CHECKIN_RESULTS.includes(sp.resultado as CheckinResult) ? (sp.resultado as CheckinResult) : undefined;
  if (sp.origem === "manual") return { result, manual: true };
  const offline = sp.origem === "offline" ? true : sp.origem === "online" ? false : undefined;
  return { result, offline };
}

/** Filtros → parâmetros de URL (links, paginação e CSV). */
export function checkinHistoryParams(f: CheckinHistoryFilters): { resultado?: string; origem?: string } {
  return { resultado: f.result, origem: f.manual ? "manual" : f.offline === undefined ? undefined : f.offline ? "offline" : "online" };
}

function historyWhere(eventId: string, f: CheckinHistoryFilters) {
  return { eventId, ...(f.result ? { result: f.result } : {}), ...(f.offline !== undefined ? { offline: f.offline } : {}), ...(f.manual ? { method: "MANUAL" as const } : {}) };
}

/** Entradas por hora local do evento ("AAAA-MM-DD HH:00"), em ordem. */
export function admittedPerHour(times: Date[], timeZone: string): { hour: string; admitted: number }[] {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" });
  const counts = new Map<string, number>();
  for (const t of times) {
    const p = Object.fromEntries(fmt.formatToParts(t).map((x) => [x.type, x.value]));
    const key = `${p.year}-${p.month}-${p.day} ${p.hour}:00`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([hour, admitted]) => ({ hour, admitted }));
}

/** Linhas por exportação do histórico. */
export const CHECKIN_EXPORT_LIMIT = 50_000;

/**
 * Histórico completo do evento (quem vê todas as leituras): página, filtros, totais por
 * resultado e entradas liberadas por hora (fuso do evento).
 */
export async function checkinHistoryReport(db: Db, actor: Actor, eventId: string, filters: CheckinHistoryFilters = {}, opts: { page?: number; pageSize?: number } = {}) {
  const { canSeeAllHistory } = await resolveCheckinAccess(db, actor, eventId);
  if (!canSeeAllHistory) throw forbidden();
  const event = await db.event.findUniqueOrThrow({ where: { id: eventId }, select: { timezone: true } });
  const pageSize = opts.pageSize ?? 50;
  const where = historyWhere(eventId, filters);
  const [total, byResult, hours] = await Promise.all([
    db.ticketCheckin.count({ where }),
    db.ticketCheckin.groupBy({ by: ["result"], where: { eventId }, _count: { _all: true } }),
    // Agrupado aqui, pelo horário que o Prisma devolve: conta de horário em SQL depende do
    // fuso da sessão do banco (o adaptador grava sem fuso).
    db.ticketCheckin.findMany({ where: { eventId, result: "ADMITTED" }, select: { scannedAt: true } }),
  ]);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, Math.floor(opts.page ?? 1) || 1), pageCount);
  const rows = await db.ticketCheckin.findMany({
    where,
    include: { ticket: { select: { code: true, holderName: true } }, scannedBy: { select: { name: true } } },
    orderBy: [{ scannedAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * pageSize,
    take: pageSize,
  });
  const counts = Object.fromEntries(CHECKIN_RESULTS.map((r) => [r, byResult.find((b) => b.result === r)?._count._all ?? 0])) as Record<CheckinResult, number>;
  const perHour = admittedPerHour(hours.map((h) => h.scannedAt), event.timezone);
  return { rows, total, page, pageCount, counts, perHour, timezone: event.timezone };
}

/** CSV do histórico com os filtros da tela; a exportação fica registrada. */
export async function exportCheckinHistory(db: Db, actor: Actor, eventId: string, filters: CheckinHistoryFilters = {}) {
  const { canSeeAllHistory } = await resolveCheckinAccess(db, actor, eventId);
  if (!canSeeAllHistory) throw forbidden();
  const event = await db.event.findUniqueOrThrow({ where: { id: eventId }, select: { timezone: true, organizationId: true, slug: true } });
  const rows = await db.ticketCheckin.findMany({
    where: historyWhere(eventId, filters),
    include: { ticket: { select: { code: true, holderName: true } }, scannedBy: { select: { name: true } } },
    orderBy: [{ scannedAt: "asc" }, { id: "asc" }],
    take: CHECKIN_EXPORT_LIMIT + 1,
  });
  const truncated = rows.length > CHECKIN_EXPORT_LIMIT;
  const items = truncated ? rows.slice(0, CHECKIN_EXPORT_LIMIT) : rows;
  await audit(db, {
    actorUserId: actor.id,
    organizationId: event.organizationId,
    action: "checkin.history_exported",
    entityType: "Event",
    entityId: eventId,
    metadata: { rows: items.length, truncated, result: filters.result ?? null, offline: filters.offline ?? null, manual: filters.manual ?? null },
  });
  return { items, truncated, timezone: event.timezone, slug: event.slug };
}
