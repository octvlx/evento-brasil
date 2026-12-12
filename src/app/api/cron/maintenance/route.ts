// Job agendado (ex.: a cada minuto): expira reservas vencidas e convites de
// transferência de ingresso vencidos, encerra eventos finalizados, registra a
// liberação da cota de meia-entrada (L7c), enfileira o lembrete dos eventos das
// próximas 24 h, reconcilia pagamentos/reembolsos com o
// provedor e, no máximo uma vez por hora, verifica os invariantes financeiros (que varrem
// as tabelas financeiras inteiras) e expurga dados pessoais vencidos (prazos provisórios em src/server/retention.ts).
// Por último verifica a saúde operacional e os alertas de segurança (ops-health.ts,
// security-alerts.ts) e enfileira os avisos antes do envio de e-mails, para o alerta
// sair na mesma passada.
// Protegido pelo CRON_SECRET: header x-cron-secret ou Authorization: Bearer (Vercel
// Schedules, vercel.json); ver src/server/cron-auth.ts.
// Cada etapa é idempotente e isolada: a falha de uma é registrada e não impede as
// demais; a resposta sai com 500 para o agendador alertar. Erro de um item da
// reconciliação (um pagamento) não é falha da etapa: vira alerta se persistir. Nada aqui é a única
// proteção: o término do evento já é reconhecido pelo relógio em todo o backend.
import { dispatchEmailOutbox } from "@/server/email/outbox";
import { db } from "@/server/db";
import { isCronAuthorized } from "@/server/cron-auth";
import { getPaymentAdapter } from "@/server/payments";
import { completeEndedEvents } from "@/server/services/events";
import { recordHalfPriceReleases } from "@/server/services/half-price";
import { expireStaleOrders } from "@/server/services/orders";
import { financeLog } from "@/server/services/finance-log";
import { logEvent } from "@/server/log";
import { operationalHealth, raiseOperationalAlerts } from "@/server/services/ops-health";
import { reconcilePayments, runFinancialInvariantsIfDue } from "@/server/services/reconciliation";
import { raiseSecurityAlerts, securityAlerts } from "@/server/services/security-alerts";
import { runRetentionPurgeIfDue } from "@/server/services/retention-purge";
import { enqueueEventReminders } from "@/server/services/event-reminders";
import { sendCheckoutReminders } from "@/server/services/checkout-reminders";
import { expireTicketTransfers } from "@/server/services/transfers";
import { runExternalSyncIfDue } from "@/server/services/external-events";
import { syncWalletPasses } from "@/server/tickets/wallet/passes";

export async function POST(req: Request) {
  if (!isCronAuthorized(req)) return new Response("forbidden", { status: 403 });
  const failed: string[] = [];
  // Só o nome da etapa e a mensagem do erro vão para o log (nunca headers ou segredos).
  const step = async <T,>(name: string, run: () => Promise<T>): Promise<T | null> => {
    try {
      return await run();
    } catch (error) {
      failed.push(name);
      logEvent("error", "cron", "step_failed", { step: name, error: error instanceof Error ? error.message : String(error) });
      return null;
    }
  };

  const expiredOrders = await step("expireStaleOrders", () => expireStaleOrders(db));
  const completedEvents = await step("completeEndedEvents", () => completeEndedEvents(db));
  // Só registra a liberação da cota de meia (auditoria); a regra já vale pelo relógio.
  const halfPriceReleases = await step("recordHalfPriceReleases", () => recordHalfPriceReleases(db));
  const expiredTransfers = await step("expireTicketTransfers", () => expireTicketTransfers(db));
  // Carteiras: passes de ingressos reembolsados, cancelados, usados ou transferidos.
  const walletPasses = await step("syncWalletPasses", () => syncWalletPasses(db));
  // Falha de um pagamento não reprova o cron: vai para o log financeiro e, se persistir,
  // para o alerta RECONCILIATION_FAILING (ops-health). Só a etapa quebrada inteira é 500.
  const reconciliation = await step("reconcilePayments", () => reconcilePayments(db, getPaymentAdapter()));
  // De hora em hora (A4 da auditoria de desempenho); entre uma e outra vale o último
  // resultado, para o alerta de invariante violado não fechar sozinho.
  const invariants = await step("checkFinancialInvariants", () => runFinancialInvariantsIfDue(db));
  const violations = invariants?.violations ?? [];
  if (invariants?.ran && violations.length) {
    // Incidente: nunca corrigir automaticamente — registrar para análise humana.
    logEvent("error", "financeiro", "invariant_violations", { violations });
  }
  for (const e of reconciliation?.errors ?? []) {
    financeLog("error", `reconciliation.${e.kind}_failed`, { orderId: e.orderId }, { entityId: e.id, message: e.message });
  }
  // Alertas: problemas que precisam de alguém (não falham o cron; o próprio problema já é o aviso).
  const health = await step("operationalHealth", async () => {
    const checks = await operationalHealth(db, new Date(), violations, reconciliation?.errors ?? []);
    return { checks, ...(await raiseOperationalAlerts(db, checks)) };
  });
  // Segurança: 2FA travado, contas bloqueadas, papéis de admin, reembolsos fora do padrão.
  const security = await step("securityAlerts", async () => {
    const checks = await securityAlerts(db);
    return { codes: checks.map((c) => c.code), ...(await raiseSecurityAlerts(db, checks)) };
  });
  // Lembrete por e-mail a quem tem ingresso, até 24 h antes do início (antes do envio).
  const reminders = await step("enqueueEventReminders", () => enqueueEventReminders(db));
  // Antes do disparo da fila: o lembrete de compra sai nesta mesma passada.
  const checkoutReminders = await step("sendCheckoutReminders", () => sendCheckoutReminders(db));
  const emailDelivery = await step("dispatchEmailOutbox", () => dispatchEmailOutbox(db));
  const retention = await step("runRetentionPurgeIfDue", () => runRetentionPurgeIfDue(db));
  // Eventos externos: coleta limitada das fontes ativas, no máximo a cada 6 h por fonte.
  const externalSync = await step("runExternalSyncIfDue", () => runExternalSyncIfDue(db));
  return Response.json(
    {
      emailDelivery,
      expiredOrders,
      completedEvents,
      halfPriceReleases,
      expiredTransfers,
      walletPasses,
      reminders,
      checkoutReminders,
      reconciliation: reconciliation && { ...reconciliation, errors: reconciliation.errors.length },
      retention,
      externalSync,
      invariantViolations: violations.map((v) => ({ code: v.code, count: v.count })),
      invariantsCheckedAt: invariants?.checkedAt?.toISOString() ?? null,
      alerts: health && { problems: health.checks.map((c) => ({ code: c.code, severity: c.severity, count: c.count })), emailsQueued: health.queued },
      securityAlerts: security && { codes: security.codes, emailsQueued: security.queued },
      failedSteps: failed,
      at: new Date().toISOString(),
    },
    { status: failed.length ? 500 : 200 },
  );
}
