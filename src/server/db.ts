import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type Prisma } from "@/generated/prisma/client";

export type Db = PrismaClient;
export type Tx = Prisma.TransactionClient;

/**
 * Força a sessão do PostgreSQL em UTC. O `@prisma/adapter-pg` envia datas em UTC SEM
 * fuso ("2026-11-20 23:10:00") e, na leitura, troca o fuso devolvido por "+00:00": ele
 * pressupõe sessão em UTC. Num servidor com outro fuso (ex.: initdb local em
 * America/Sao_Paulo) o instante gravado ficava deslocado (23:10Z virava 23:10-03) e
 * `now()`, comparações e agrupamentos por hora em SQL divergiam do que o app lê.
 * Vai no parâmetro `options` da URL (o `pg` dá prioridade à URL sobre a configuração),
 * somado ao que já houver lá; um TimeZone anterior é substituído.
 */
export function withUtcSession(connectionString: string): string {
  const url = new URL(connectionString);
  const current = (url.searchParams.get("options") ?? "").replace(/-c\s*TimeZone=\S+/gi, "").trim();
  url.searchParams.set("options", [current, "-c TimeZone=UTC"].filter(Boolean).join(" "));
  return url.toString();
}

/**
 * O `pg` 8 já trata `sslmode=prefer|require|verify-ca` como `verify-full` (certificado e
 * nome do servidor conferidos), mas avisa em todo processo que isso muda no pg 9. A URL
 * do Neon vem da integração da Vercel com `sslmode=require` e não pode ser editada, então
 * o modo é escrito explicitamente aqui: mesma conexão de hoje, sem o aviso, e sem cair
 * para uma verificação mais fraca quando o pg mudar. `disable` e URL sem sslmode (banco
 * local) ficam como estão.
 */
export function withExplicitSslMode(connectionString: string): string {
  const url = new URL(connectionString);
  if (!/^(prefer|require|verify-ca)$/i.test(url.searchParams.get("sslmode") ?? "")) return connectionString;
  url.searchParams.set("sslmode", "verify-full");
  return url.toString();
}

/**
 * Pool do `pg` por instância (B5 da auditoria de desempenho). Antes ficava no padrão do
 * `pg` sem estar escrito em lugar nenhum. Com o Fluid Compute uma instância atende várias
 * requisições ao mesmo tempo, então o teto vale para todas elas juntas:
 * - `max`: conexões abertas por instância. Padrão 10 (o mesmo de antes); DATABASE_POOL_MAX
 *   muda sem deploy de código. A URL da produção é a do pooler do Neon, que aguenta muitas
 *   conexões de cliente; o limite real do Postgres fica atrás dele.
 * - `connectionTimeoutMillis`: espera por uma conexão livre. Antes era sem limite (uma
 *   requisição podia ficar parada até o tempo máximo da Function); agora falha em 15 s com
 *   erro claro no log, o que também mostra quando o pool ficou pequeno.
 */
export function poolSettings(raw = process.env.DATABASE_POOL_MAX) {
  const n = Number(raw);
  return { max: Number.isInteger(n) && n >= 1 && n <= 100 ? n : 10, connectionTimeoutMillis: 15_000 };
}

export function createPrismaClient(connectionString = process.env.DATABASE_URL): PrismaClient {
  if (!connectionString) throw new Error("DATABASE_URL não definida");
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: withUtcSession(withExplicitSslMode(connectionString)), ...poolSettings() }) });
}

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export const db: PrismaClient = globalForPrisma.prisma ?? createPrismaClient();
if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;

/** Opções padrão para transações críticas (estoque, pagamentos, check-in). */
export const TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 } as const;
