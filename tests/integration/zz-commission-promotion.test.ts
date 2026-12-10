// Promoção de comissão com data de fim: no fim, a regra anterior volta sozinha.
import { beforeEach, describe, expect, it } from "vitest";
import { currentPlatformCommissionRule, deleteCommissionRule, resolveCommissionRule, setCommissionRule } from "@/server/services/commission";
import { db, makeEvent, makeOrg, makeUser, resetDb } from "../support/fixtures";

beforeEach(resetDb);

const promo = { percentBps: 0, fixedCentsPerTicket: 150, bearer: "BUYER" as const, processingFeeBearer: "ORGANIZER" as const, refundCommissionOnRefund: true };
const HOUR = 60 * 60_000;

async function admin() {
  const u = await makeUser({ admin: true });
  return { ...u, adminRoles: ["SUPER_ADMIN" as const] };
}

describe("promoção de comissão", () => {
  it("vale até o fim e depois a regra padrão volta sozinha, também no checkout", async () => {
    const a = await admin();
    const event = await makeEvent(await makeOrg(await makeUser()));
    const end = new Date(Date.now() + HOUR);
    const rule = await setCommissionRule(db, a, { scope: "PLATFORM", ...promo, activeTo: end });
    expect(rule.activeTo?.getTime()).toBe(end.getTime());

    expect((await currentPlatformCommissionRule(db))?.id).toBe(rule.id);
    expect((await resolveCommissionRule(db, event.organizationId, event.id, new Date(end.getTime() - 1))).percentBps).toBe(0);
    const after = await resolveCommissionRule(db, event.organizationId, event.id, new Date(end.getTime() + 1));
    expect(after).toMatchObject({ percentBps: 700, fixedCentsPerTicket: 0, bearer: "ORGANIZER", activeTo: null });
    expect(after.activeFrom.getTime()).toBe(end.getTime());

    const log = await db.auditLog.findFirstOrThrow({ where: { action: "commission_rule.created", entityId: rule.id } });
    expect(log.metadata).toMatchObject({ restoredVersion: after.policyVersion });
  });

  it("uma nova versão durante a promoção substitui o retorno agendado sem copiar a promoção", async () => {
    const a = await admin();
    await setCommissionRule(db, a, { scope: "PLATFORM", ...promo, activeTo: new Date(Date.now() + HOUR) });
    const end2 = new Date(Date.now() + 2 * HOUR);
    await setCommissionRule(db, a, { scope: "PLATFORM", ...promo, fixedCentsPerTicket: 100, activeTo: end2 });

    const scheduled = await db.commissionRule.findMany({ where: { scope: "PLATFORM", activeFrom: { gt: new Date() } } });
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]).toMatchObject({ percentBps: 700, fixedCentsPerTicket: 0 });
    expect(scheduled[0].activeFrom.getTime()).toBe(end2.getTime());

    // Sem data de fim: encerra a promoção e o retorno agendado sai.
    const plain = await setCommissionRule(db, a, { scope: "PLATFORM", ...promo, percentBps: 500 });
    expect(await db.commissionRule.count({ where: { scope: "PLATFORM", activeFrom: { gt: new Date() } } })).toBe(0);
    expect((await currentPlatformCommissionRule(db))?.id).toBe(plain.id);
  });

  it("excluir a promoção em curso traz a regra anterior de volta e apaga o retorno agendado", async () => {
    const a = await admin();
    const rule = await setCommissionRule(db, a, { scope: "PLATFORM", ...promo, activeTo: new Date(Date.now() + HOUR) });
    const result = await deleteCommissionRule(db, a, rule.id);
    expect(result.reactivated).toBe("platform:default:v1");
    const rules = await db.commissionRule.findMany({ where: { scope: "PLATFORM" } });
    expect(rules).toHaveLength(1);
    expect(rules[0]).toMatchObject({ policyVersion: "platform:default:v1", activeTo: null });
  });

  it("não exclui a regra que volta depois da promoção da plataforma", async () => {
    const a = await admin();
    await setCommissionRule(db, a, { scope: "PLATFORM", ...promo, activeTo: new Date(Date.now() + HOUR) });
    const scheduled = await db.commissionRule.findFirstOrThrow({ where: { scope: "PLATFORM", activeFrom: { gt: new Date() } } });
    await expect(deleteCommissionRule(db, a, scheduled.id)).rejects.toMatchObject({ code: "INVALID_STATE" });
  });

  it("recusa fim no passado ou a mais de um ano", async () => {
    const a = await admin();
    await expect(setCommissionRule(db, a, { scope: "PLATFORM", ...promo, activeTo: new Date(Date.now() - 1000) })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(setCommissionRule(db, a, { scope: "PLATFORM", ...promo, activeTo: new Date(Date.now() + 400 * 24 * HOUR) })).rejects.toMatchObject({ code: "VALIDATION" });
    expect(await db.commissionRule.count()).toBe(1);
  });
});
