import "server-only";
import { randomUUID } from "node:crypto";
import type { Db, Tx } from "../db";
import { encryptPII, decryptPII, hashToken } from "../crypto";
import { AppError } from "../errors";
import {
  getEmailAdapter,
  EmailDeliveryError,
  type EmailAdapter,
  type EmailMessage,
} from "./index";
export async function consumeEmailRateLimit(
  db: Db,
  key: string,
  limit: number,
  windowMs: number,
) {
  await db.$transaction(async (tx) => {
    const hashed = hashToken(key);
    await tx.$executeRawUnsafe(
      "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
      hashed,
    );
    const now = new Date();
    const current = await tx.emailRateLimit.findUnique({
      where: { key: hashed },
    });
    const fresh =
      !current || now.getTime() - current.windowStartedAt.getTime() >= windowMs;
    if (!fresh && current.count >= limit)
      throw new AppError(
        "RATE_LIMITED",
        "Aguarde antes de solicitar outro e-mail.",
      );
    await tx.emailRateLimit.upsert({
      where: { key: hashed },
      create: { key: hashed, count: 1, windowStartedAt: now },
      update: fresh
        ? { count: 1, windowStartedAt: now }
        : { count: { increment: 1 } },
    });
  });
}
function encodeMessage(msg: EmailMessage) {
  return encryptPII(
    JSON.stringify({
      ...msg,
      attachments: msg.attachments?.map((a) => ({
        ...a,
        content: Buffer.from(a.content).toString("base64"),
      })),
    }),
  );
}
function decodeMessage(value: string): EmailMessage {
  const msg = JSON.parse(decryptPII(value));
  return {
    ...msg,
    attachments: msg.attachments?.map(
      (a: { filename: string; content: string; contentType: string }) => ({
        ...a,
        content: Buffer.from(a.content, "base64"),
      }),
    ),
  };
}
interface EmailInput {
  dedupeKey: string;
  template: string;
  recipient: string;
  message?: Omit<EmailMessage, "to">;
  payload?: Record<string, unknown>;
  expiresAt?: Date;
}
const outboxRow = (input: EmailInput) => ({
  dedupeKey: input.dedupeKey,
  template: input.template,
  recipient: input.recipient.toLowerCase(),
  messageEncrypted: input.message
    ? encodeMessage({ ...input.message, to: input.recipient })
    : undefined,
  payloadEncrypted: input.payload
    ? encryptPII(JSON.stringify(input.payload))
    : undefined,
  expiresAt: input.expiresAt,
});
export async function enqueueEmail(client: Db | Tx, input: EmailInput) {
  return client.emailOutbox.upsert({
    where: { dedupeKey: input.dedupeKey },
    create: outboxRow(input),
    update: {},
  });
}
/**
 * Vários e-mails numa instrução só (INSERT … ON CONFLICT DO NOTHING): o que já está na
 * fila com a mesma dedupeKey fica como está, igual a `enqueueEmail`. Para caminhos
 * quentes (confirmação do pagamento, com o evento travado), onde cada `upsert` custava
 * três consultas.
 */
export async function enqueueEmails(client: Db | Tx, inputs: EmailInput[]) {
  if (!inputs.length) return 0;
  const { count } = await client.emailOutbox.createMany({ data: inputs.map(outboxRow), skipDuplicates: true });
  return count;
}
/**
 * Cancela e-mails ainda na fila cujo link deixou de valer (convite reenviado ou
 * revogado, transferência de responsável cancelada/recusada/substituída). Só QUEUED:
 * um PROCESSING pode já ter saído e segue o fluxo normal. Apaga o conteúdo cifrado.
 */
export async function cancelQueuedEmails(client: Db | Tx, keys: { prefix: string } | string[], reason: string) {
  if (Array.isArray(keys) && !keys.length) return 0;
  const { count } = await client.emailOutbox.updateMany({
    where: { status: "QUEUED", dedupeKey: Array.isArray(keys) ? { in: keys } : { startsWith: keys.prefix } },
    data: { status: "CANCELLED", messageEncrypted: null, payloadEncrypted: null, errorCode: reason, leaseToken: null, lockedUntil: null },
  });
  return count;
}

// A reserva é curta, mas o banco pode estar acordando (Neon): folga acima dos 5 s padrão.
const CLAIM_TX_OPTIONS = { maxWait: 10_000, timeout: 20_000 } as const;

export async function dispatchEmailOutbox(
  db: Db,
  opts: { limit?: number; ids?: string[]; adapter?: EmailAdapter } = {},
) {
  const adapter = opts.adapter ?? getEmailAdapter();
  let sent = 0,
    failed = 0;
  for (let i = 0; i < Math.min(opts.limit ?? 20, 100); i++) {
    const now = new Date();
    const job = await db.$transaction(async (tx) => {
      // Escolhe e trava a mensagem numa consulta só. SKIP LOCKED: outra rodada (cron
      // repetido, worker) que já segura uma linha não faz esta esperar; ela pega a
      // próxima. Esperar a trava estourava o tempo da transação e derrubava o lote.
      const ids = opts.ids ?? null;
      const [locked] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "EmailOutbox"
        WHERE (${ids}::text[] IS NULL OR id = ANY(${ids}::text[]))
          AND ((status = 'QUEUED' AND "nextAttemptAt" <= ${now})
            OR (status = 'PROCESSING' AND "lockedUntil" < ${now}))
        ORDER BY "createdAt" ASC
        LIMIT 1
        FOR UPDATE SKIP LOCKED`;
      if (!locked) return null;
      const current = await tx.emailOutbox.findUnique({ where: { id: locked.id } });
      if (!current) return { skipped: true as const };
      if (current.expiresAt && current.expiresAt <= now) {
        await tx.emailOutbox.update({
          where: { id: current.id },
          data: {
            status: "CANCELLED",
            messageEncrypted: null,
            payloadEncrypted: null,
            errorCode: "EXPIRED",
            leaseToken: null,
            lockedUntil: null,
          },
        });
        return { skipped: true as const };
      }
      // Provider idempotency is limited to24h. Never blindly retry ambiguous older deliveries.
      if (
        current.firstAttemptAt &&
        now.getTime() - current.firstAttemptAt.getTime() > 23 * 3_600_000
      ) {
        await tx.emailOutbox.update({
          where: { id: current.id },
          data: {
            status: "UNKNOWN",
            errorCode: "IDEMPOTENCY_WINDOW_EXPIRED",
            leaseToken: null,
            lockedUntil: null,
          },
        });
        return { skipped: true as const };
      }
      return tx.emailOutbox.update({
        where: { id: current.id },
        data: {
          status: "PROCESSING",
          provider: adapter.id,
          attemptCount: { increment: 1 },
          firstAttemptAt: current.firstAttemptAt ?? now,
          lockedUntil: new Date(now.getTime() + 120_000),
          leaseToken: randomUUID(),
        },
      });
    }, CLAIM_TX_OPTIONS);
    if (!job) break;
    if ("skipped" in job) continue;
    try {
      let encoded = job.messageEncrypted;
      if (!encoded) {
        const payload = JSON.parse(decryptPII(job.payloadEncrypted!));
        const { buildQueuedOrderEmail } =
          await import("../services/notifications");
        const message = await buildQueuedOrderEmail(
          db,
          job.template,
          payload.orderId,
        );
        if (!message) {
          await db.emailOutbox.updateMany({
            where: { id: job.id, leaseToken: job.leaseToken },
            data: {
              status: "CANCELLED",
              payloadEncrypted: null,
              errorCode: "RESOURCE_NO_LONGER_ELIGIBLE",
              lockedUntil: null,
              leaseToken: null,
            },
          });
          continue;
        }
        encoded = encodeMessage(message);
        const prepared = await db.emailOutbox.updateMany({
          where: {
            id: job.id,
            status: "PROCESSING",
            leaseToken: job.leaseToken,
          },
          data: { messageEncrypted: encoded },
        });
        if (!prepared.count) continue;
      }
      const receipt = await adapter.send(decodeMessage(encoded), {
        idempotencyKey: "email/" + job.id,
      });
      const updated = await db.emailOutbox.updateMany({
        where: { id: job.id, status: "PROCESSING", leaseToken: job.leaseToken },
        data: {
          status: "SENT",
          providerMessageId: receipt?.id ?? null,
          sentAt: new Date(),
          errorCode: null,
          messageEncrypted: null,
          payloadEncrypted: null,
          lockedUntil: null,
          leaseToken: null,
        },
      });
      sent += updated.count;
    } catch (error) {
      const safe =
        error instanceof EmailDeliveryError
          ? error
          : new EmailDeliveryError("DELIVERY_FAILED", true);
      const retry = safe.retryable && job.attemptCount < 5;
      await db.emailOutbox.updateMany({
        where: { id: job.id, status: "PROCESSING", leaseToken: job.leaseToken },
        data: {
          status: retry ? "QUEUED" : "FAILED",
          failedAt: new Date(),
          errorCode: safe.code,
          nextAttemptAt: new Date(
            Date.now() + Math.min(60_000 * 2 ** job.attemptCount, 3_600_000),
          ),
          lockedUntil: null,
          leaseToken: null,
        },
      });
      failed++;
    }
  }
  // Minimize retained encrypted content for terminal/abandoned deliveries after7days.
  await db.emailOutbox.updateMany({
    where: {
      createdAt: { lt: new Date(Date.now() - 7 * 86_400_000) },
      status: { in: ["SENT", "FAILED", "CANCELLED", "UNKNOWN"] },
    },
    data: { messageEncrypted: null, payloadEncrypted: null },
  });
  await db.emailRateLimit.deleteMany({
    where: { windowStartedAt: { lt: new Date(Date.now() - 2 * 86_400_000) } },
  });
  return { sent, failed };
}

/** Operator-only retry; no public arbitrary-send endpoint. Preserve provider key and audit attempt count. */
export async function retryFailedEmail(db: Db, id: string) {
  const now = new Date();
  const job = await db.emailOutbox.findUnique({ where: { id } });
  if (
    !job ||
    job.status !== "FAILED" ||
    (!job.messageEncrypted && !job.payloadEncrypted) ||
    (job.expiresAt && job.expiresAt <= now) ||
    (job.firstAttemptAt &&
      now.getTime() - job.firstAttemptAt.getTime() >= 23 * 3_600_000)
  )
    throw new AppError(
      "VALIDATION",
      "Envio não elegível para retentativa automática segura. Revise o registro no provedor.",
    );
  return db.emailOutbox.updateMany({
    where: { id, status: "FAILED" },
    data: { status: "QUEUED", nextAttemptAt: now, errorCode: null },
  });
}
