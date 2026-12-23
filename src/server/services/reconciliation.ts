// Reconciliação e verificação de invariantes financeiros.
//
// O provedor é a fonte da verdade para pagamentos; o banco é a fonte da verdade
// para estoque, ingressos e razão. Este módulo recupera o que ficou para trás
// quando um webhook se perde ou o processo cai no meio de uma operação, e
// detecta (sem corrigir em silêncio) qualquer inconsistência.
import "server-only";
import { Prisma } from "@/generated/prisma/client";
import type { Db } from "../db";
import { PaymentNotYetFoundError, type PaymentProviderAdapter } from "../payments/types";
import { financeLog } from "./finance-log";
import { applyPaymentSnapshot, isForeignWebhook, syncPaymentFromProvider, type ApplyOutcome } from "./payments";
import { resumeRefund, retryFailedRefunds } from "./refunds";

export interface ReconciliationReport {
  webhooksReprocessed: number;
  paymentsSynced: number;
  settledPaymentsSynced: number;
  paymentsLinked: number;
  paymentsClosedNotFound: number;
  /** Sem id do provedor e ainda não encontrados, dentro da janela de espera (checkout abandonado): sem erro. */
  paymentsAwaitingProvider: number;
  paymentsNeedReview: number;
  /** Sem id do provedor, consultados há pouco: esperam o intervalo antes de nova consulta. */
  paymentsLinkBackedOff: number;
  refundsResumed: number;
  /** Reembolsos FAILED reprocessados automaticamente nesta rodada (e quantos deram certo). */
  refundsRetried: number;
  refundsRetrySucceeded: number;
  /** Reembolsos FAILED que esgotaram as tentativas ou foram bloqueados: exigem o admin. */
  refundsAwaitingAdminDecision: number;
  /** `since`: desde quando a cobrança está pendente (alerta de falha persistente, ops-health). */
  errors: { kind: string; id: string; orderId?: string; message: string; since?: Date }[];
}

const WEBHOOK_GRACE_MS = 2 * 60_000;

/**
 * Intervalo entre consultas de uma cobrança sem id do provedor: cresce com a idade dela
 * (1/6 da idade, entre 5 e 60 min). Checkout abandonado fica até 1 dia na janela de
 * espera e uma falha do provedor pode durar horas: consultar a cada minuto só gastava
 * chamadas ao provedor. A última consulta fica em `updatedAt`.
 */
export function linkCheckIntervalMs(createdAt: Date, now: Date): number {
  return Math.min(60 * 60_000, Math.max(5 * 60_000, (now.getTime() - createdAt.getTime()) / 6));
}

/**
 * Idempotente: pode rodar a cada minuto (cron). Considera "parado" o que está
 * sem progresso há `staleMinutes`.
 */
export async function reconcilePayments(
  db: Db,
  adapter: PaymentProviderAdapter,
  now = new Date(),
  opts: { staleMinutes?: number; limit?: number } = {},
): Promise<ReconciliationReport> {
  const cutoff = new Date(now.getTime() - (opts.staleMinutes ?? 10) * 60_000);
  const limit = opts.limit ?? 200;
  const report: ReconciliationReport = {
    webhooksReprocessed: 0,
    paymentsSynced: 0,
    settledPaymentsSynced: 0,
    paymentsLinked: 0,
    paymentsClosedNotFound: 0,
    paymentsAwaitingProvider: 0,
    paymentsNeedReview: 0,
    paymentsLinkBackedOff: 0,
    refundsResumed: 0,
    refundsRetried: 0,
    refundsRetrySucceeded: 0,
    refundsAwaitingAdminDecision: 0,
    errors: [],
  };
  const fail = (kind: string, id: string, err: unknown, orderId?: string, since?: Date) =>
    report.errors.push({ kind, id, orderId, message: String(err).slice(0, 300), ...(since ? { since } : {}) });

  // 1. Webhooks registrados cujo processamento falhou (o provedor pode não reenviar).
  const hooks = await db.paymentWebhookEvent.findMany({
    where: { provider: adapter.id, processedAt: null, providerPaymentId: { not: null }, receivedAt: { lt: new Date(now.getTime() - WEBHOOK_GRACE_MS) } },
    take: limit,
  });
  for (const h of hooks) {
    try {
      const outcome = await syncPaymentFromProvider(db, adapter, h.providerPaymentId!);
      await db.paymentWebhookEvent.update({ where: { id: h.id }, data: { processedAt: new Date(), processingResult: `reconciled:${outcome}`, error: null } });
      report.webhooksReprocessed++;
    } catch (err) {
      if (await isForeignWebhook(adapter, h.providerPaymentId!, h.payload)) {
        await db.paymentWebhookEvent.update({ where: { id: h.id }, data: { processedAt: new Date(), processingResult: "ignored_unknown_account", error: null } });
        continue;
      }
      fail("webhook", h.id, err);
    }
  }

  // 2. Pagamentos pendentes há muito tempo: o webhook pode ter se perdido.
  const pending = await db.payment.findMany({
    where: { provider: adapter.id, status: "PENDING", providerPaymentId: { not: null }, createdAt: { lt: cutoff } },
    take: limit,
  });
  for (const p of pending) {
    try {
      await syncPaymentFromProvider(db, adapter, p.providerPaymentId!);
      report.paymentsSynced++;
    } catch (err) {
      fail("payment", p.id, err, p.orderId, p.createdAt);
    }
  }

  // Pagamentos pagos/disputados continuam sujeitos a estorno e chargeback.
  // Fila independente das pendências: um grupo não pode consumir o limite do outro.
  // updatedAt registra também a consulta; ordenar pelo mais antigo faz a fila
  // avançar entre execuções, inclusive quando uma consulta falha.
  const settled = await db.payment.findMany({
    where: { provider: adapter.id, status: { in: ["PAID", "DISPUTED"] }, providerPaymentId: { not: null }, updatedAt: { lt: cutoff } },
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    take: limit,
  });
  for (const p of settled) {
    try {
      await syncPaymentFromProvider(db, adapter, p.providerPaymentId!);
      report.settledPaymentsSynced++;
    } catch (err) {
      fail("settled-payment", p.id, err, p.orderId);
    }
    // Nunca sobrescreve um estado financeiro confirmado por webhook concorrente.
    await db.payment.updateMany({
      where: { id: p.id, status: { in: ["PAID", "DISPUTED"] } },
      data: { updatedAt: now },
    });
  }

  // 3. Pagamentos sem id do provedor: o processo caiu entre criar no provedor e salvar o id.
  // Consultadas há menos que o intervalo (linkCheckIntervalMs) esperam; as mais antigas
  // primeiro, para as que esperam não tomarem o limite das que estão na vez.
  const unlinked = await db.payment.findMany({
    where: { provider: adapter.id, status: "PENDING", providerPaymentId: null, method: { not: "FREE" }, createdAt: { lt: cutoff } },
    orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
    take: limit,
  });
  // Registra a consulta (só se a cobrança segue pendente e sem vínculo) para a próxima esperar.
  const touch = (id: string) => db.payment.updateMany({ where: { id, status: "PENDING", providerPaymentId: null }, data: { updatedAt: now } });
  for (const p of unlinked) {
    if (now.getTime() - p.updatedAt.getTime() < linkCheckIntervalMs(p.createdAt, now)) {
      report.paymentsLinkBackedOff++;
      continue;
    }
    try {
      if (!adapter.findPaymentByReference) {
        // Sem como consultar com segurança: sinaliza para revisão manual, nunca marca como pago/falho às cegas.
        if (p.failureReason !== "PROVIDER_LINK_MISSING") {
          await db.payment.update({ where: { id: p.id }, data: { failureReason: "PROVIDER_LINK_MISSING" } });
        }
        report.paymentsNeedReview++;
        continue;
      }
      const snapshot = await adapter.findPaymentByReference(p.idempotencyKey);
      if (!snapshot) {
        // O provedor confirma que a cobrança nunca existiu.
        await db.payment.updateMany({ where: { id: p.id, status: "PENDING" }, data: { status: "FAILED", failureReason: "provider_create_not_found" } });
        report.paymentsClosedNotFound++;
        continue;
      }
      await db.payment.update({ where: { id: p.id }, data: { providerPaymentId: snapshot.providerPaymentId, providerRawStatus: snapshot.rawStatus, failureReason: null } });
      await applyPaymentSnapshot(db, adapter, snapshot);
      report.paymentsLinked++;
    } catch (err) {
      // Checkout abandonado dentro da janela: tenta de novo depois do intervalo, sem log de erro.
      if (err instanceof PaymentNotYetFoundError) report.paymentsAwaitingProvider++;
      else fail("payment-link", p.id, err, p.orderId, p.createdAt);
      await touch(p.id);
    }
  }

  // 4. Reembolsos parados em REQUESTED/PROCESSING.
  const refunds = await db.refund.findMany({ where: { status: { in: ["REQUESTED", "PROCESSING"] }, updatedAt: { lt: cutoff } }, take: limit });
  for (const r of refunds) {
    try {
      await resumeRefund(db, adapter, r.id);
      report.refundsResumed++;
    } catch (err) {
      fail("refund", r.id, err, r.orderId);
    }
  }

  // 5. Reembolsos FAILED: retentativas limitadas; esgotadas, ficam para decisão do admin.
  const retry = await retryFailedRefunds(db, adapter, now, limit);
  report.refundsRetried = retry.retried;
  report.refundsRetrySucceeded = retry.succeeded;
  report.refundsAwaitingAdminDecision = retry.awaitingAdminDecision;
  report.errors.push(...retry.errors);
  return report;
}

export type OrderPaymentCheck = "updated" | "unchanged" | "unavailable";
const NO_PROGRESS: ApplyOutcome[] = ["no_change", "already_processed", "unknown_payment", "account_mismatch"];

/**
 * Reconsulta sob demanda as tentativas de um pedido que aguarda pagamento, sem depender
 * do webhook. Só lê o provedor e aplica o status autoritativo pelo mesmo caminho do
 * webhook (idempotente, sob trava do pedido): não cria cobrança nem reembolso, e só
 * age em pedidos PENDING_PAYMENT, onde a confirmação não dispara reembolso automático.
 * A autorização (dono do pedido) e o limite de frequência ficam com quem chama.
 */
export async function reconcileOrderPayments(db: Db, adapter: PaymentProviderAdapter, orderId: string): Promise<OrderPaymentCheck> {
  const order = await db.order.findUnique({
    where: { id: orderId },
    select: {
      status: true,
      // FAILED com checkout: o comprador pode ter pagado depois de um cartão recusado.
      payments: { where: { provider: adapter.id, status: { in: ["PENDING", "FAILED"] } }, orderBy: { createdAt: "asc" } },
    },
  });
  if (!order || order.status !== "PENDING_PAYMENT") return "unchanged";
  let result: OrderPaymentCheck = "unchanged";
  for (const p of order.payments) {
    try {
      let outcome: ApplyOutcome | null = null;
      if (adapter.findCheckoutPayment && p.providerPreferenceId) {
        const snapshot = await adapter.findCheckoutPayment(p.idempotencyKey);
        if (snapshot) outcome = await applyPaymentSnapshot(db, adapter, snapshot);
      } else if (p.providerPaymentId && p.status === "PENDING") {
        outcome = await syncPaymentFromProvider(db, adapter, p.providerPaymentId);
      } else if (!p.providerPaymentId && p.status === "PENDING" && p.method === "PIX" && p.failureReason && adapter.findPaymentByReference) {
        // A resposta da criação do PIX se perdeu: se a cobrança existe, recupera o QR code.
        const snapshot = await adapter.findPaymentByReference(p.idempotencyKey);
        if (snapshot) {
          await db.payment.updateMany({ where: { id: p.id, status: "PENDING", providerPaymentId: null }, data: { providerPaymentId: snapshot.providerPaymentId, providerRawStatus: snapshot.rawStatus, failureReason: null } });
          outcome = await applyPaymentSnapshot(db, adapter, snapshot);
        }
      }
      if (outcome && !NO_PROGRESS.includes(outcome) && result !== "unavailable") result = "updated";
    } catch (err) {
      if (err instanceof PaymentNotYetFoundError) continue;
      result = "unavailable";
      financeLog("warn", "reconciliation.order_check_failed", { orderId, paymentId: p.id }, { message: String(err).slice(0, 300) });
    }
  }
  return result;
}

export interface InvariantViolation {
  code: string;
  description: string;
  ids: string[];
}

/** Teto de cada consulta e da verificação inteira: varrem as tabelas financeiras completas. */
export const INVARIANT_STATEMENT_TIMEOUT_MS = 30_000;
const INVARIANT_TX_TIMEOUT_MS = 120_000;

/**
 * Verifica os invariantes financeiros no banco inteiro. Não corrige nada:
 * qualquer violação é um incidente para análise humana.
 *
 * As consultas varrem tabelas inteiras (razão, ingressos, pedidos, reembolsos): rodam uma
 * de cada vez, numa única conexão, numa transação só de leitura com foto única do banco
 * (REPEATABLE READ) e teto por consulta. Antes eram ~17 em paralelo, até 10 conexões
 * do pool ao mesmo tempo, a cada minuto. O cron chama `runFinancialInvariantsIfDue`.
 */
export async function checkFinancialInvariants(db: Db): Promise<InvariantViolation[]> {
  const checks: [string, string, Prisma.Sql][] = [
    [
      "LEDGER_UNBALANCED",
      "Transação do razão com débitos ≠ créditos",
      Prisma.sql`SELECT "idempotencyKey" AS id FROM "FinancialLedgerEntry"
        GROUP BY "idempotencyKey"
        HAVING SUM(CASE WHEN direction = 'DEBIT' THEN "amountCents" ELSE -"amountCents" END) <> 0`,
    ],
    [
      "RESERVED_COUNTER_MISMATCH",
      "quantityReserved ≠ soma das reservas ativas",
      Prisma.sql`SELECT t.id FROM "TicketType" t
        LEFT JOIN (SELECT "ticketTypeId", SUM(quantity) AS q FROM "TicketInventoryReservation" WHERE status = 'ACTIVE' GROUP BY 1) r
          ON r."ticketTypeId" = t.id
        WHERE t."quantityReserved" <> COALESCE(r.q, 0)`,
    ],
    [
      "SOLD_COUNTER_MISMATCH",
      "quantitySold ≠ ingressos emitidos",
      Prisma.sql`SELECT t.id FROM "TicketType" t
        LEFT JOIN (SELECT "ticketTypeId", COUNT(*) AS c FROM "IssuedTicket" GROUP BY 1) i ON i."ticketTypeId" = t.id
        WHERE t."quantitySold" <> COALESCE(i.c, 0)`,
    ],
    [
      "ACTIVE_RESERVATION_ON_CLOSED_ORDER",
      "Reserva ativa em pedido que não está aguardando pagamento",
      Prisma.sql`SELECT r.id FROM "TicketInventoryReservation" r JOIN "Order" o ON o.id = r."orderId"
        WHERE r.status = 'ACTIVE' AND o.status <> 'PENDING_PAYMENT'`,
    ],
    [
      "PAID_ORDER_TICKET_COUNT",
      "Pedido pago com quantidade de ingressos diferente dos itens",
      Prisma.sql`SELECT o.id FROM "Order" o
        JOIN (SELECT "orderId", SUM(quantity) AS q FROM "OrderItem" GROUP BY 1) i ON i."orderId" = o.id
        LEFT JOIN (SELECT "orderId", COUNT(*) AS c FROM "IssuedTicket" GROUP BY 1) t ON t."orderId" = o.id
        WHERE o.status = 'PAID' AND COALESCE(t.c, 0) <> i.q`,
    ],
    [
      "ORDER_TOTALS_MISMATCH",
      "Totais do pedido ≠ soma dos itens (preço, taxa de serviço ou comissão)",
      Prisma.sql`SELECT o.id FROM "Order" o
        JOIN (SELECT "orderId",
                SUM(("unitPriceCents" + "serviceFeePerUnitCents") * quantity) AS total,
                SUM("serviceFeePerUnitCents" * quantity) AS fee,
                SUM("commissionPerUnitCents" * quantity) AS comm
              FROM "OrderItem" GROUP BY 1) i ON i."orderId" = o.id
        WHERE i.total <> o."totalCents" OR i.fee <> o."serviceFeeCents" OR i.comm <> o."commissionCents"`,
    ],
    [
      "OVER_REFUND",
      "Reembolsos concluídos acima do valor do pedido",
      Prisma.sql`SELECT o.id FROM "Order" o
        JOIN (SELECT "orderId", SUM("amountCents") AS s FROM "Refund" WHERE status = 'SUCCEEDED' GROUP BY 1) r ON r."orderId" = o.id
        WHERE r.s > o."totalCents"`,
    ],
    [
      "NEGATIVE_CUSTOMER_FUNDS",
      "Pedido com mais estornado do que recebido no razão (reembolso e chargeback lançados juntos, por exemplo)",
      // Cada transação balanceia sozinha; este confere o saldo do pedido entre transações.
      Prisma.sql`SELECT "orderId" AS id FROM "FinancialLedgerEntry"
        WHERE account = 'CUSTOMER_FUNDS' AND "orderId" IS NOT NULL
        GROUP BY "orderId"
        HAVING SUM(CASE WHEN direction = 'DEBIT' THEN "amountCents" ELSE -"amountCents" END) < 0`,
    ],
    [
      "PAID_ORDER_WITHOUT_SALE_ENTRY",
      "Pedido pago sem lançamento de venda no razão",
      Prisma.sql`SELECT o.id FROM "Order" o
        WHERE o.status IN ('PAID', 'REFUND_PENDING', 'REFUNDED', 'DISPUTED') AND o."totalCents" > 0
          AND NOT EXISTS (SELECT 1 FROM "FinancialLedgerEntry" l WHERE l."idempotencyKey" = 'sale:' || o.id)`,
    ],
    [
      "REVOKED_TICKET_ON_PAID_ORDER",
      "Ingresso revogado em pedido ainda pago (sem reembolso/chargeback)",
      // Reembolso parcial revoga ingressos com o pedido pago: esses têm reembolso ligado.
      Prisma.sql`SELECT t.id FROM "IssuedTicket" t JOIN "Order" o ON o.id = t."orderId"
        JOIN "Event" e ON e.id = t."eventId"
        LEFT JOIN "Refund" r ON r.id = t."refundId"
        WHERE t.status = 'REVOKED' AND o.status = 'PAID' AND e.status <> 'CANCELLED'
          AND (r.id IS NULL OR r.status = 'REJECTED')`,
    ],
    [
      "PARTIAL_REFUND_AMOUNT_MISMATCH",
      "Reembolso parcial com valor diferente dos ingressos que cobre (preço + taxa = devolvido + retido)",
      Prisma.sql`SELECT r.id FROM "Refund" r
        LEFT JOIN (SELECT t."refundId", SUM(oi."unitPriceCents" + oi."serviceFeePerUnitCents") AS s
                   FROM "IssuedTicket" t JOIN "OrderItem" oi ON oi.id = t."orderItemId" GROUP BY 1) c ON c."refundId" = r.id
        WHERE r.partial AND r.status <> 'REJECTED' AND COALESCE(c.s, 0) <> r."amountCents" + r."retainedFeeCents"`,
    ],
    [
      "REFUND_PENDING_WITHOUT_OPEN_REFUND",
      "Pedido aguardando reembolso sem reembolso em aberto (AWAITING_APPROVAL/REQUESTED/PROCESSING/FAILED)",
      Prisma.sql`SELECT o.id FROM "Order" o
        WHERE o.status = 'REFUND_PENDING'
          AND NOT EXISTS (SELECT 1 FROM "Refund" r WHERE r."orderId" = o.id AND r.status IN ('AWAITING_APPROVAL', 'REQUESTED', 'PROCESSING', 'FAILED'))`,
    ],
    [
      "OPEN_REFUND_ON_PAID_ORDER",
      "Reembolso integral em aberto em pedido pago (seria reprocessado com os ingressos válidos)",
      // O parcial em aberto deixa o pedido PAID de propósito (os demais ingressos valem).
      Prisma.sql`SELECT r.id FROM "Refund" r JOIN "Order" o ON o.id = r."orderId"
        WHERE r.status IN ('AWAITING_APPROVAL', 'REQUESTED', 'PROCESSING', 'FAILED') AND o.status = 'PAID' AND NOT r.partial`,
    ],
    [
      "VALID_TICKET_ON_REFUND_PENDING_ORDER",
      "Ingresso válido em pedido aguardando reembolso (entrada e estorno ao mesmo tempo)",
      Prisma.sql`SELECT t.id FROM "IssuedTicket" t JOIN "Order" o ON o.id = t."orderId"
        WHERE t.status = 'VALID' AND o.status = 'REFUND_PENDING'`,
    ],
    // ── Cupons e links (ADR 0002) ──
    [
      "COUPON_COUNTERS_MISMATCH",
      "Contadores do cupom ≠ pedidos (reservado = pendentes; resgatado = pedidos com ingressos emitidos)",
      // Resgatado conta pedidos com ingresso emitido (nunca apagado): cobre gratuito,
      // pago, tardio, reembolsado e chargeback, e exclui o pagamento tardio sem estoque.
      // Igualdade exata: o uso acima de maxUses (tardio, auditado) não é divergência do contador.
      Prisma.sql`SELECT c.id FROM "Coupon" c
        LEFT JOIN (SELECT o."couponId",
                     SUM(CASE WHEN o.status = 'PENDING_PAYMENT' THEN 1 ELSE 0 END) AS reserved,
                     SUM(CASE WHEN EXISTS (SELECT 1 FROM "IssuedTicket" t WHERE t."orderId" = o.id) THEN 1 ELSE 0 END) AS redeemed
                   FROM "Order" o WHERE o."couponId" IS NOT NULL GROUP BY 1) x ON x."couponId" = c.id
        WHERE c."timesReserved" <> COALESCE(x.reserved, 0) OR c."timesRedeemed" <> COALESCE(x.redeemed, 0)`,
    ],
    [
      "ORDER_DISCOUNT_MISMATCH",
      "Desconto do pedido ≠ soma dos descontos dos itens",
      Prisma.sql`SELECT o.id FROM "Order" o
        JOIN (SELECT "orderId", SUM("discountPerUnitCents" * quantity) AS d FROM "OrderItem" GROUP BY 1) i ON i."orderId" = o.id
        WHERE i.d <> o."discountCents"`,
    ],
    [
      "COUPON_TENANT_MISMATCH",
      "Cupom ou link ligado a evento, tipo de ingresso ou cupom de outro evento/organização",
      Prisma.sql`SELECT o.id FROM "Order" o JOIN "Coupon" c ON c.id = o."couponId"
          WHERE c."eventId" IS NOT NULL AND c."eventId" <> o."eventId"
        UNION ALL
        SELECT o.id FROM "Order" o JOIN "TrackingLink" l ON l.id = o."trackingLinkId"
          WHERE l."eventId" <> o."eventId"
        UNION ALL
        SELECT ct."couponId" || ':' || ct."ticketTypeId" FROM "CouponTicketType" ct
          JOIN "Coupon" c ON c.id = ct."couponId"
          JOIN "TicketType" tt ON tt.id = ct."ticketTypeId"
          JOIN "Event" e ON e.id = tt."eventId"
          WHERE e."organizationId" <> c."organizationId" OR (c."eventId" IS NOT NULL AND tt."eventId" <> c."eventId")
        UNION ALL
        SELECT l.id FROM "TrackingLink" l JOIN "Coupon" c ON c.id = l."couponId"
          WHERE c."organizationId" <> l."organizationId" OR (c."eventId" IS NOT NULL AND c."eventId" <> l."eventId")`,
    ],
  ];
  const results = await db.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe("SET TRANSACTION READ ONLY");
      await tx.$executeRawUnsafe(`SET LOCAL statement_timeout = ${INVARIANT_STATEMENT_TIMEOUT_MS}`);
      const rows: { id: string }[][] = [];
      for (const [, , sql] of checks) rows.push(await tx.$queryRaw<{ id: string }[]>(sql));
      return rows;
    },
    { isolationLevel: "RepeatableRead", maxWait: 10_000, timeout: INVARIANT_TX_TIMEOUT_MS },
  );
  return checks
    .map(([code, description], i) => ({ code, description, ids: results[i].map((r) => String(r.id)) }))
    .filter((v) => v.ids.length > 0);
}

/** O cron de manutenção roda a cada minuto; a verificação completa, no máximo uma vez por intervalo. */
export const INVARIANTS_INTERVAL_MS = 3_600_000;
const INVARIANTS_RUN = { entityType: "FinancialInvariants", entityId: "scheduled" } as const;
const INVARIANTS_CHECKED = "financial_invariants.checked";
const INVARIANTS_FAILED = "financial_invariants.failed";
/** Ids guardados por violação na auditoria (a contagem fica completa em `count`). */
const STORED_IDS = 200;

export interface ScheduledInvariants {
  /** true = verificou agora; false = devolve o resultado da última verificação. */
  ran: boolean;
  /** Violações abertas (as desta rodada ou as da última verificação concluída). */
  violations: (InvariantViolation & { count: number })[];
  checkedAt: Date | null;
}

type StoredViolation = { code: string; description: string; count: number; ids: string[] };

/**
 * Roda `checkFinancialInvariants` se a última tentativa (concluída ou não) tiver mais de
 * INVARIANTS_INTERVAL_MS; senão devolve as violações da última verificação concluída,
 * para o alerta INVARIANT_VIOLATION (ops-health) continuar aberto entre uma e outra.
 * Cada execução vai para a auditoria, com o horário `now` (o mesmo da comparação). A falha
 * também, para não repetir a varredura a cada minuto; ela ainda chega ao cron, que responde
 * 500. Duas chamadas simultâneas podem rodar ambas: a verificação só lê. O admin vê a
 * verificação feita na hora em /admin/pagamentos.
 */
export async function runFinancialInvariantsIfDue(db: Db, now = new Date()): Promise<ScheduledInvariants> {
  const runs = { ...INVARIANTS_RUN, action: { in: [INVARIANTS_CHECKED, INVARIANTS_FAILED] } };
  const lastAttempt = await db.auditLog.findFirst({ where: runs, orderBy: { createdAt: "desc" }, select: { createdAt: true } });
  if (lastAttempt && now.getTime() - lastAttempt.createdAt.getTime() < INVARIANTS_INTERVAL_MS) {
    const last = await db.auditLog.findFirst({ where: { ...INVARIANTS_RUN, action: INVARIANTS_CHECKED }, orderBy: { createdAt: "desc" }, select: { createdAt: true, metadata: true } });
    const stored = ((last?.metadata as { violations?: StoredViolation[] } | null)?.violations ?? []).filter((v) => v.count > 0);
    return { ran: false, violations: stored, checkedAt: last?.createdAt ?? null };
  }
  let violations: InvariantViolation[];
  try {
    violations = await checkFinancialInvariants(db);
  } catch (error) {
    await db.auditLog.create({ data: { action: INVARIANTS_FAILED, ...INVARIANTS_RUN, createdAt: now, metadata: { error: error instanceof Error ? error.message : String(error) } } });
    throw error;
  }
  const counted = violations.map((v) => ({ ...v, count: v.ids.length }));
  const stored: StoredViolation[] = counted.map((v) => ({ code: v.code, description: v.description, count: v.count, ids: v.ids.slice(0, STORED_IDS) }));
  await db.auditLog.create({ data: { action: INVARIANTS_CHECKED, ...INVARIANTS_RUN, createdAt: now, metadata: { violations: stored } } });
  return { ran: true, violations: counted, checkedAt: now };
}
