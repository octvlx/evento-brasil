// Lembrete de compra não concluída ("carrinho abandonado"), só com consentimento.
//
// A pessoa marca, na revisão da compra, que quer um lembrete. Se em CHECKOUT_REMINDER_AFTER
// sem mexer no carrinho ela não pagou, o cron de manutenção envia UM e-mail com o link do
// evento. Nada de reserva, preço ou prazo prometidos no texto: a compra é conferida de novo.
//
// Idempotente: reminderSentAt (gravado na mesma transação da fila, com o carrinho travado)
// e a dedupeKey da fila. reminderSentAt também marca o carrinho resolvido sem envio.
import "server-only";
import type { Db } from "../db";
import { env } from "../env";
import { enqueueEmail } from "../email/outbox";
import { transactionalEmail } from "../email/templates";
import { formatDateLong, formatTime } from "@/lib/datetime";

const HOUR = 3_600_000;
/** Tempo sem mexer no carrinho antes do lembrete. */
export const CHECKOUT_REMINDER_AFTER_MS = 1 * HOUR;
/** Carrinhos por passada do cron (o resto fica para a próxima). */
const DRAFTS_PER_RUN = 50;

/** Texto do lembrete. Exportado para teste. */
export function checkoutReminderLines(e: { title: string; startsAt: Date; timezone: string }): string[] {
  return [
    `Você começou a comprar ingressos para ${e.title} (${formatDateLong(e.startsAt, e.timezone)}, às ${formatTime(e.startsAt, e.timezone)}) e não concluiu a compra.`,
    "Os ingressos não ficam guardados: a disponibilidade e os valores são conferidos de novo quando você voltar.",
    "Você recebeu este e-mail porque pediu um lembrete ao revisar a compra. É o único lembrete desta compra.",
  ];
}

/**
 * Enfileira os lembretes devidos. Pula (e marca como resolvido) o carrinho cuja pessoa já
 * pagou um pedido deste evento depois de criá-lo, ou cujo evento saiu de venda.
 */
export async function sendCheckoutReminders(db: Db, now = new Date()) {
  const due = await db.checkoutDraft.findMany({
    where: {
      reminderConsentAt: { not: null },
      reminderSentAt: null,
      userId: { not: null },
      updatedAt: { lte: new Date(now.getTime() - CHECKOUT_REMINDER_AFTER_MS) },
      expiresAt: { gt: now },
    },
    select: { id: true },
    orderBy: { updatedAt: "asc" },
    take: DRAFTS_PER_RUN,
  });
  let queued = 0,
    skipped = 0;
  for (const { id } of due) {
    const sent = await db.$transaction(async (tx) => {
      // Trava o carrinho: duas passadas simultâneas do cron não enviam em dobro.
      await tx.$queryRaw`SELECT id FROM "CheckoutDraft" WHERE id = ${id} FOR UPDATE`;
      const draft = await tx.checkoutDraft.findUnique({
        where: { id },
        select: {
          id: true,
          userId: true,
          createdAt: true,
          expiresAt: true,
          reminderConsentAt: true,
          reminderSentAt: true,
          user: { select: { email: true, status: true } },
          event: { select: { id: true, slug: true, title: true, startsAt: true, timezone: true, status: true, suspendedAt: true, salesEndAt: true } },
        },
      });
      if (!draft || draft.reminderSentAt || !draft.reminderConsentAt || !draft.userId || !draft.user) return null;
      const e = draft.event;
      const onSale = e.status === "PUBLISHED" && !e.suspendedAt && e.salesEndAt > now && e.startsAt > now;
      const paid = await tx.order.count({ where: { userId: draft.userId, eventId: e.id, status: "PAID", createdAt: { gte: draft.createdAt } } });
      const send = onSale && paid === 0 && draft.user.status === "ACTIVE";
      if (send) {
        await enqueueEmail(tx, {
          dedupeKey: `checkout-reminder:${draft.id}`,
          template: "CHECKOUT_REMINDER",
          recipient: draft.user.email,
          message: transactionalEmail("cart", "Seus ingressos estão esperando", checkoutReminderLines(e), `${env().APP_URL}/eventos/${e.slug}`),
          // Nunca chega depois de o carrinho vencer ou as vendas acabarem.
          expiresAt: new Date(Math.min(draft.expiresAt.getTime(), e.salesEndAt.getTime())),
        });
      }
      await tx.checkoutDraft.update({ where: { id: draft.id }, data: { reminderSentAt: now } });
      return send;
    });
    if (sent) queued++;
    else if (sent === false) skipped++;
  }
  return { queued, skipped };
}
