import type { Prisma } from "@/generated/prisma/client";
import { zonedDateKey, zonedLocalToUtc } from "@/lib/datetime";

// Regra única de visibilidade pública de eventos externos, usada pelo catálogo (cidades),
// pela busca (sugestões e resultados), pelos destaques e pelas páginas. Fica num módulo
// leve para o catálogo não depender do serviço de importação.

const HOUR_MS = 3600_000;
/** Sem horário (gravado à meia-noite local): o dia inteiro. Com horário: 8 h a partir do início. */
const VISIBLE_MS = { withTime: 8 * HOUR_MS, dateOnly: 24 * HOUR_MS };

/** O evento ainda está dentro da janela pública (a fonte não informa o término). */
export function externalEventIsCurrent(e: { startsAt: Date; hasTime: boolean }, now = new Date()): boolean {
  return e.startsAt.getTime() > now.getTime() - (e.hasTime ? VISIBLE_MS.withTime : VISIBLE_MS.dateOnly);
}

/** Publicado, visto na última coleta (não ausente, não cancelado), não terminado e de fonte autorizada. */
export const publicExternalWhere = (now = new Date()): Prisma.ExternalEventWhereInput => ({
  review: "PUBLISHED",
  sourceStatus: "ACTIVE",
  // Mesma janela de externalEventIsCurrent.
  OR: [
    { hasTime: false, startsAt: { gt: new Date(now.getTime() - VISIBLE_MS.dateOnly) } },
    { hasTime: true, startsAt: { gt: new Date(now.getTime() - VISIBLE_MS.withTime) } },
  ],
  source: { status: { not: "NEEDS_AUTHORIZATION" } },
});

/**
 * Início de "hoje" para eventos externos: meia-noite em Brasília menos 1 h, para incluir
 * os eventos de hoje de todos os fusos do Brasil (o mais adiantado, Noronha, é UTC−2).
 * Evento sem horário fica gravado à meia-noite local do dia: some no dia seguinte.
 */
export function externalTodayStart(now = new Date()): Date {
  return new Date(zonedLocalToUtc(`${zonedDateKey(now, "America/Sao_Paulo")}T00:00`, "America/Sao_Paulo").getTime() - 3600_000);
}

/** O dia do evento (no fuso dele) é anterior a hoje: já aconteceu. */
export function externalEventIsPast(e: { startsAt: Date; timezone: string }, now = new Date()): boolean {
  return zonedDateKey(e.startsAt, e.timezone) < zonedDateKey(now, e.timezone);
}
