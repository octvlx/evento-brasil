import "server-only";
import { hashToken } from "./crypto";
import { db as defaultDb, type Db, type Tx } from "./db";
import { AppError } from "./errors";

// Limitador com janela fixa guardado no Postgres (tabela RateLimitBucket), para
// valer entre instâncias e sobreviver a reinícios. A chave lógica vira HMAC: o
// banco não guarda IP nem id em claro. Janelas vencidas saem no expurgo programado.

const limited = () => new AppError("RATE_LIMITED", "Muitas tentativas. Aguarde alguns minutos e tente novamente.");

/**
 * Soma 1 ao contador da chave e devolve o total da janela atual. Um único
 * INSERT ... ON CONFLICT: chamadas simultâneas nunca se perdem nem se duplicam.
 */
async function hit(client: Db | Tx, key: string, windowMs: number): Promise<number> {
  const now = new Date();
  const resetAt = new Date(now.getTime() + windowMs);
  const rows = await client.$queryRaw<{ count: number }[]>`
    INSERT INTO "RateLimitBucket" ("key", "count", "resetAt")
    VALUES (${hashToken(key)}, 1, ${resetAt})
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "RateLimitBucket"."resetAt" <= ${now} THEN 1 ELSE "RateLimitBucket"."count" + 1 END,
      "resetAt" = CASE WHEN "RateLimitBucket"."resetAt" <= ${now} THEN EXCLUDED."resetAt" ELSE "RateLimitBucket"."resetAt" END
    RETURNING "count"`;
  return Number(rows[0].count);
}

/**
 * Soma 1 e devolve o total da janela, sem recusar: para quem decide o bloqueio por conta
 * própria, inclusive dentro de uma transação (o contador entra no mesmo commit).
 */
export function countAttempt(client: Db | Tx, key: string, windowMs: number): Promise<number> {
  return hit(client, key, windowMs);
}

/** Conta toda chamada (ex.: cadastro, leituras de check-in). */
export async function rateLimit(key: string, limit: number, windowMs: number, client: Db = defaultDb) {
  if ((await hit(client, key, windowMs)) > limit) throw limited();
}

/**
 * Limitador em memória, por instância, para rotas públicas só de leitura chamadas a cada
 * tecla ou abertura (sugestões da busca, visualização de evento externo). Não grava no
 * banco: o limitador do Postgres custava uma escrita por requisição (M4 da auditoria de
 * desempenho). Cada instância conta à parte, então o teto real é o limite × instâncias:
 * serve para conter abuso grosseiro, não para nada que precise valer entre instâncias
 * (login, cupom, check-in, cadastro continuam no banco). A barreira por IP de verdade é
 * a regra de limite no firewall da Vercel.
 */
const memoryBuckets = new Map<string, { count: number; resetAt: number }>();
const MEMORY_BUCKETS_MAX = 50_000;

export function memoryRateLimit(key: string, limit: number, windowMs: number, nowMs = Date.now()) {
  const bucket = memoryBuckets.get(key);
  if (!bucket || bucket.resetAt <= nowMs) {
    if (memoryBuckets.size >= MEMORY_BUCKETS_MAX) {
      // Muitas chaves: descarta as vencidas; se nenhuma venceu, recomeça do zero (só abre o teto).
      for (const [k, b] of memoryBuckets) if (b.resetAt <= nowMs) memoryBuckets.delete(k);
      if (memoryBuckets.size >= MEMORY_BUCKETS_MAX) memoryBuckets.clear();
    }
    memoryBuckets.set(key, { count: 1, resetAt: nowMs + windowMs });
    return;
  }
  if (++bucket.count > limit) throw limited();
}

/** Para logins: só falhas contam; sucesso zera o contador. */
export const failureLimiter = {
  async assert(key: string, limit: number, _windowMs: number, client: Db = defaultDb) {
    const bucket = await client.rateLimitBucket.findUnique({ where: { key: hashToken(key) } });
    if (bucket && bucket.resetAt > new Date() && bucket.count >= limit) throw limited();
  },
  async fail(key: string, windowMs: number, client: Db = defaultDb) {
    await hit(client, key, windowMs);
  },
  async reset(key: string, client: Db | Tx = defaultDb) {
    await client.rateLimitBucket.deleteMany({ where: { key: hashToken(key) } });
  },
};
