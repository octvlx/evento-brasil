import { beforeEach, describe, expect, it } from "vitest";
import { createCheckoutDraft, setCheckoutReminderConsent } from "@/server/services/checkout-review";
import { CHECKOUT_REMINDER_AFTER_MS, sendCheckoutReminders } from "@/server/services/checkout-reminders";
import { buyAndPay, db, makeEvent, makeOrg, makeUser, orderInput, resetDb } from "../support/fixtures";

beforeEach(resetDb);

async function setup() {
  const owner = await makeUser();
  const org = await makeOrg(owner);
  const event = await makeEvent(org, { tickets: [{ priceCents: 10000, quantityTotal: 10 }] });
  const buyer = await makeUser();
  const draft = await createCheckoutDraft(db, orderInput(event.id, [{ ticketTypeId: event.ticketTypes[0].id, quantity: 1 }]));
  return { buyer, event, ...draft };
}

/** Momento em que o lembrete já está devido para um carrinho mexido agora. */
const later = () => new Date(Date.now() + CHECKOUT_REMINDER_AFTER_MS + 60_000);
const reminders = () => db.emailOutbox.findMany({ where: { template: "CHECKOUT_REMINDER" } });

describe("lembrete de compra não concluída", () => {
  it("sem consentimento não envia nada", async () => {
    await setup();
    expect(await sendCheckoutReminders(db, later())).toEqual({ queued: 0, skipped: 0 });
    expect(await reminders()).toHaveLength(0);
  });

  it("com consentimento envia um único e-mail, para a conta, depois do prazo", async () => {
    const x = await setup();
    // O carrinho anônimo passa a ser da conta ao consentir (com o segredo do carrinho).
    await expect(setCheckoutReminderConsent(db, x.buyer, x.draftId, true)).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(await setCheckoutReminderConsent(db, x.buyer, x.draftId, true, x.token)).toEqual({ consent: true });
    expect((await db.checkoutDraft.findUniqueOrThrow({ where: { id: x.draftId } })).userId).toBe(x.buyer.id);

    // Antes do prazo: nada.
    expect(await sendCheckoutReminders(db, new Date())).toEqual({ queued: 0, skipped: 0 });
    // Depois: um e-mail, e as próximas passadas não repetem.
    expect(await sendCheckoutReminders(db, later())).toEqual({ queued: 1, skipped: 0 });
    expect(await sendCheckoutReminders(db, later())).toEqual({ queued: 0, skipped: 0 });
    const sent = await reminders();
    expect(sent).toHaveLength(1);
    expect(sent[0].recipient).toBe(x.buyer.email);
    expect(sent[0].dedupeKey).toBe(`checkout-reminder:${x.draftId}`);

    // Desligar e religar depois do envio não manda outro.
    await setCheckoutReminderConsent(db, x.buyer, x.draftId, false, x.token);
    await setCheckoutReminderConsent(db, x.buyer, x.draftId, true, x.token);
    expect(await sendCheckoutReminders(db, later())).toEqual({ queued: 0, skipped: 0 });
  });

  it("quem desligou antes do prazo não recebe", async () => {
    const x = await setup();
    await setCheckoutReminderConsent(db, x.buyer, x.draftId, true, x.token);
    await setCheckoutReminderConsent(db, x.buyer, x.draftId, false, x.token);
    expect(await sendCheckoutReminders(db, later())).toEqual({ queued: 0, skipped: 0 });
    expect(await reminders()).toHaveLength(0);
  });

  it("quem já pagou um pedido do evento não recebe, e o carrinho fica resolvido", async () => {
    const x = await setup();
    await setCheckoutReminderConsent(db, x.buyer, x.draftId, true, x.token);
    await buyAndPay(x.buyer, x.event.id, [{ ticketTypeId: x.event.ticketTypes[0].id, quantity: 1 }]);
    expect(await sendCheckoutReminders(db, later())).toEqual({ queued: 0, skipped: 1 });
    expect(await reminders()).toHaveLength(0);
    expect((await db.checkoutDraft.findUniqueOrThrow({ where: { id: x.draftId } })).reminderSentAt).not.toBeNull();
  });

  it("evento fora de venda não recebe lembrete", async () => {
    const x = await setup();
    await setCheckoutReminderConsent(db, x.buyer, x.draftId, true, x.token);
    await db.event.update({ where: { id: x.event.id }, data: { salesEndAt: new Date(Date.now() - 60_000) } });
    expect(await sendCheckoutReminders(db, later())).toEqual({ queued: 0, skipped: 1 });
    expect(await reminders()).toHaveLength(0);
  });
});
