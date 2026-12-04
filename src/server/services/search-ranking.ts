// Busca textual dos eventos públicos com relevância, no PostgreSQL. Sem extensão
// (unaccent/pg_trgm): acentos saem com translate() e tudo o que não é letra/número vira
// espaço, igual a `normalizeSearchText` no TypeScript. Resumo e descrição (o texto longo)
// já vêm normalizados em "Event"."searchText", mantido por trigger (migração
// 20261203120000_event_search_text): normalizá-los aqui custava ~150 ms por passada com
// 500 eventos, em cada busca e sugestão. Os campos curtos (título, local, cidade,
// categoria, organizador) continuam normalizados na consulta.
// Consultas sempre parametrizadas ($queryRaw com template do Prisma).
import "server-only";
import { Prisma } from "@/generated/prisma/client";
import { normalizeSearchText, searchTokens } from "@/lib/search-query";
import type { Db } from "../db";

/** Também na função SQL "eb_search_norm" da migração: os dois precisam ser idênticos. */
export const ACCENTED = "áàâãäåéèêëíìîïóòôõöúùûüçñýÿ";
export const PLAIN = "aaaaaaeeeeiiiiooooouuuucnyy";

/** Expressão SQL normalizada, com espaço nas pontas (casamento por palavra inteira). */
export const norm = (sql: Prisma.Sql) => Prisma.sql`(' ' || regexp_replace(translate(lower(coalesce(${sql}, '')), ${ACCENTED}, ${PLAIN}), '[^a-z0-9]+', ' ', 'g') || ' ')`;

// Mesmas regras de `publicEventWhere` (catalog.ts): publicado, não suspenso, não privado,
// não encerrado e de organização aprovada. Quem usa os ids ainda aplica `publicEventWhere`.
const PUBLIC = (now: Date) => Prisma.sql`e.status = 'PUBLISHED' AND e."suspendedAt" IS NULL AND NOT e."isUnlisted" AND e."endsAt" > ${now} AND o.status = 'APPROVED'`;

const like = (s: string) => `%${s}%`;

export interface RankOptions {
  citySlug?: string | null;
  /** Categoria reconhecida com confiança ("teatro"): conta como correspondência. */
  categoryId?: string | null;
  now?: Date;
  limit?: number;
  categorySlug?: string;
  dateRange?: { from: Date; to: Date };
  priceRange?: { min: number; max?: number };
}

/**
 * Eventos públicos que correspondem ao texto, do mais relevante ao menos:
 * título igual (100) › título começando (70) › palavra do título (55) › trecho do
 * título (45) › categoria reconhecida (35) › local (30) › organizador (20) ›
 * resumo/descrição (15), +5 por palavra no título. Correspondência = todas as
 * palavras relevantes em algum campo (título, resumo, descrição, local, cidade,
 * categoria, organizador) ou a categoria reconhecida. Com `citySlug`, só a cidade.
 */
function rankingQuery(text: string, opts: RankOptions = {}): Prisma.Sql {
  const tokens = searchTokens(text);
  const phrase = normalizeSearchText(text);
  if (!tokens.length && !opts.categoryId) return Prisma.sql`SELECT NULL::text AS id, 0::int AS score, NULL::timestamptz AS "startsAt" WHERE FALSE`;
  const now = opts.now ?? new Date();
  const city = opts.citySlug ? Prisma.sql`AND (c.slug = ${opts.citySlug} OR vc.slug = ${opts.citySlug})` : Prisma.empty;
  const category = opts.categoryId ?? "";
  const all = tokens.length ? Prisma.join(tokens.map((t) => Prisma.sql`doc LIKE ${like(` ${t}`)}`), " AND ") : Prisma.sql`FALSE`;
  const perToken = tokens.length ? Prisma.join(tokens.map((t) => Prisma.sql`(CASE WHEN t LIKE ${like(` ${t}`)} THEN 5 ELSE 0 END)`), " + ") : Prisma.sql`0`;
  const p = ` ${phrase} `;
  const categoryFilter = opts.categorySlug ? Prisma.sql`AND k.slug = ${opts.categorySlug}` : Prisma.empty;
  const dateFilter = opts.dateRange ? Prisma.sql`AND e."startsAt" < ${opts.dateRange.to} AND e."endsAt" > ${opts.dateRange.from}` : Prisma.empty;
  const priceFilter = opts.priceRange ? Prisma.sql`AND EXISTS (
    SELECT 1 FROM "TicketType" tt WHERE tt."eventId" = e.id AND tt."isHidden" = FALSE
      AND tt."priceCents" >= ${opts.priceRange.min}
      ${opts.priceRange.max === undefined ? Prisma.empty : Prisma.sql`AND tt."priceCents" <= ${opts.priceRange.max}`})` : Prisma.empty;
  // `doc` (todos os campos) é a soma das partes já normalizadas: cada parte começa e termina
  // com espaço, então "palavra começando com o termo" casa igual ao texto normalizado inteiro.
  // Sem searchText (linha que o trigger ainda não viu), normaliza na hora.
  return Prisma.sql`
    WITH docs AS (
      SELECT id, "startsAt", "categoryId", t, v, org, d, t || d || v || cn || vcn || kn || org AS doc FROM (
      SELECT e.id, e."startsAt", e."categoryId",
             ${norm(Prisma.sql`e.title`)} AS t,
             ${norm(Prisma.sql`v.name`)} AS v,
             ${norm(Prisma.sql`o.name`)} AS org,
             coalesce(e."searchText", ${norm(Prisma.sql`coalesce(e.summary, '') || ' ' || e.description`)}) AS d,
             ${norm(Prisma.sql`c.name`)} AS cn,
             ${norm(Prisma.sql`vc.name`)} AS vcn,
             ${norm(Prisma.sql`k.name`)} AS kn
        FROM "Event" e
        JOIN "Organization" o ON o.id = e."organizationId"
        JOIN "EventCategory" k ON k.id = e."categoryId"
        LEFT JOIN "Venue" v ON v.id = e."venueId"
        LEFT JOIN "City" c ON c.id = e."cityId"
        LEFT JOIN "City" vc ON vc.id = v."cityId"
       WHERE ${PUBLIC(now)} ${city} ${categoryFilter} ${dateFilter} ${priceFilter}
      ) parts
    )
    SELECT id, score::int AS score, "startsAt" FROM (
      SELECT id, "startsAt", "categoryId", (${all}) AS matched,
             (CASE WHEN t = ${p} THEN 100 WHEN t LIKE ${`${p}%`} THEN 70 WHEN t LIKE ${like(p)} THEN 55 WHEN ${phrase.length >= 3} AND t LIKE ${like(phrase)} THEN 45 ELSE 0 END)
           + (CASE WHEN "categoryId" = ${category} THEN 35 ELSE 0 END)
           + (CASE WHEN ${phrase.length >= 3} AND v LIKE ${like(phrase)} THEN 30 ELSE 0 END)
           + (CASE WHEN ${phrase.length >= 3} AND org LIKE ${like(phrase)} THEN 20 ELSE 0 END)
           + (CASE WHEN ${phrase.length >= 3} AND d LIKE ${like(phrase)} THEN 15 ELSE 0 END)
           + ${perToken} AS score
        FROM docs
    ) ranked
    WHERE matched OR "categoryId" = ${category}
    ORDER BY score DESC, "startsAt" ASC, id ASC
    `;
}

/** Sugestões têm limite próprio; resultados paginados contam todas as correspondências. */
export async function rankPublicEvents(db: Db, text: string, opts: RankOptions = {}): Promise<{ id: string; score: number }[]> {
  return db.$queryRaw`${rankingQuery(text, opts)} LIMIT ${opts.limit ?? 500}`;
}

export async function rankPublicEventPage(db: Db, text: string, opts: RankOptions, offset: number, take: number) {
  const [result] = await db.$queryRaw<{ total: number; ids: string[] }[]>`
    WITH matches AS (${rankingQuery(text, opts)})
    SELECT (SELECT count(*)::int FROM matches) AS total,
           ARRAY(SELECT id FROM matches ORDER BY score DESC, "startsAt" ASC, id ASC OFFSET ${offset} LIMIT ${take}) AS ids`;
  return result;
}

/** Cidades (id) com evento público que corresponde ao texto: sugestões "Rock em São Paulo". */
export async function citiesWithMatchingEvents(db: Db, text: string, opts: Omit<RankOptions, "citySlug" | "limit"> = {}): Promise<Set<string>> {
  const ids = (await rankPublicEvents(db, text, opts)).map((r) => r.id);
  if (!ids.length) return new Set();
  const rows = await db.event.findMany({ where: { id: { in: ids } }, select: { cityId: true, venue: { select: { cityId: true } } } });
  return new Set(rows.flatMap((r) => [r.cityId, r.venue?.cityId].filter((x): x is string => !!x)));
}

// Ordem alfabética de pt-BR em SQL sem depender da collation (produção usa C.UTF-8, que poria
// "Á…" depois de "Z…"): acentos trocados antes do lower(), que na collation C da libc só mexe em ASCII.
const ORDER_ACCENTED = ACCENTED + ACCENTED.toUpperCase();
const ORDER_PLAIN = PLAIN + PLAIN.toUpperCase();
const alphaKey = (sql: Prisma.Sql) => Prisma.sql`lower(translate(${sql}, ${ORDER_ACCENTED}, ${ORDER_PLAIN}))`;

/** Locais com evento público cujo nome contém o texto (palavra começando com ele). */
export async function publicVenuesMatching(db: Db, text: string, limit = 4, now = new Date()) {
  const phrase = normalizeSearchText(text);
  if (phrase.length < 2) return [];
  return db.$queryRaw<{ id: string; name: string; city: string; state: string }[]>`
    SELECT v.id, v.name, c.name AS city, c.state
      FROM "Venue" v JOIN "City" c ON c.id = v."cityId"
     WHERE ${norm(Prisma.sql`v.name`)} LIKE ${like(` ${phrase}`)}
       AND EXISTS (SELECT 1 FROM "Event" e JOIN "Organization" o ON o.id = e."organizationId" WHERE e."venueId" = v.id AND ${PUBLIC(now)})
     ORDER BY ${alphaKey(Prisma.sql`v.name`)} ASC, v.name ASC
     LIMIT ${limit}`;
}
