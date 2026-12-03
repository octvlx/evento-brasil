// Regra de comissão travada durante a compra: corrigir uma versão "sem uso" não pode
// acontecer no meio de uma compra que já leu os valores dela.
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { lockCommissionRuleForOrder, updateCommissionRule } from "@/server/services/commission";
import { db, makeEvent, makeOrg, makeUser, resetDb } from "../support/fixtures";

beforeEach(resetDb);

async function setup() {
  const owner = await makeUser();
  const org = await makeOrg(owner);
  const event = await makeEvent(org);
  const rule = await db.commissionRule.create({ data: { scope: "EVENT", eventId: event.id, percentBps: 1000, bearer: "BUYER", policyVersion: `test:${randomUUID()}` } });
  const admin = await makeUser({ admin: true });
  return { event, rule, admin: { ...admin, adminRoles: ["SUPER_ADMIN" as const] } };
}

const values = { percentBps: 500, fixedCentsPerTicket: 0, bearer: "BUYER" as const, processingFeeBearer: "ORGANIZER" as const, refundCommissionOnRefund: true, fixedFeeRefundable: true };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("regra de comissão na compra", () => {
  it("a correção espera a compra que está usando a regra terminar", async () => {
    const { event, rule, admin } = await setup();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const lockedP = new Promise<void>((r) => (locked = r));
    const purchase = db.$transaction(async (tx) => {
      const r = await lockCommissionRuleForOrder(tx, event.organizationId, event.id);
      locked();
      await gate;
      return r.percentBps;
    }, { timeout: 20_000 });
    await lockedP;

    let done = false;
    const correction = updateCommissionRule(db, admin, rule.id, values).finally(() => (done = true));
    await sleep(500);
    expect(done).toBe(false); // bloqueada pela compra em andamento
    release();
    expect(await purchase).toBe(1000);
    await correction;
    expect((await db.commissionRule.findUniqueOrThrow({ where: { id: rule.id } })).percentBps).toBe(500);
  });

  it("a compra que chega durante a correção espera e lê os valores já corrigidos", async () => {
    const { event, rule } = await setup();
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const lockedP = new Promise<void>((r) => (locked = r));
    // Correção em andamento: mesma trava que lockUnusedRule (FOR UPDATE) e o novo valor.
    const correction = db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "CommissionRule" WHERE id = ${rule.id} FOR UPDATE`;
      await tx.commissionRule.update({ where: { id: rule.id }, data: { percentBps: 500 } });
      locked();
      await gate;
    }, { timeout: 20_000 });
    await lockedP;

    let done = false;
    const purchase = db.$transaction((tx) => lockCommissionRuleForOrder(tx, event.organizationId, event.id), { timeout: 20_000 }).finally(() => (done = true));
    await sleep(500);
    expect(done).toBe(false);
    release();
    await correction;
    expect((await purchase).percentBps).toBe(500);
  });
});
