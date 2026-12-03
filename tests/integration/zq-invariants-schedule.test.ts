// ZQ — invariantes financeiros no cron (A4 da auditoria de desempenho): a varredura
// completa roda no máximo uma vez por INVARIANTS_INTERVAL_MS; entre uma e outra, o último
// resultado continua valendo (o alerta não fecha sozinho), e a falha também espera o intervalo.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { operationalHealth } from "@/server/services/ops-health";
import { checkFinancialInvariants, INVARIANTS_INTERVAL_MS, runFinancialInvariantsIfDue } from "@/server/services/reconciliation";
import { db, makeEvent, makeOrg, makeUser, resetDb } from "../support/fixtures";

beforeEach(resetDb);

const at = (ms: number) => new Date(Date.now() + ms);
const runs = () => db.auditLog.findMany({ where: { entityType: "FinancialInvariants" }, orderBy: { createdAt: "asc" } });

async function brokenCounter() {
  const event = await makeEvent(await makeOrg(await makeUser()));
  const tt = event.ticketTypes[0];
  // Contador sem reserva por trás: RESERVED_COUNTER_MISMATCH.
  await db.ticketType.update({ where: { id: tt.id }, data: { quantityReserved: { increment: 1 } } });
  return tt;
}

describe("ZQ — invariantes de hora em hora", () => {
  it("verifica na primeira chamada, reaproveita dentro do intervalo e verifica de novo depois", async () => {
    const first = await runFinancialInvariantsIfDue(db);
    expect(first).toMatchObject({ ran: true, violations: [] });

    const tt = await brokenCounter();
    // Dentro do intervalo: não varre (a violação nova ainda não aparece).
    expect(await runFinancialInvariantsIfDue(db, at(INVARIANTS_INTERVAL_MS / 2))).toMatchObject({ ran: false, violations: [] });

    const later = await runFinancialInvariantsIfDue(db, at(INVARIANTS_INTERVAL_MS + 60_000));
    expect(later.ran).toBe(true);
    expect(later.violations).toEqual([expect.objectContaining({ code: "RESERVED_COUNTER_MISMATCH", ids: [tt.id], count: 1 })]);
    expect((await runs()).map((r) => r.action)).toEqual(["financial_invariants.checked", "financial_invariants.checked"]);

    // Entre verificações a violação continua aberta, e o alerta também.
    const reused = await runFinancialInvariantsIfDue(db, at(INVARIANTS_INTERVAL_MS + 120_000));
    expect(reused).toMatchObject({ ran: false, violations: [expect.objectContaining({ code: "RESERVED_COUNTER_MISMATCH", count: 1 })] });
    const health = await operationalHealth(db, new Date(), reused.violations);
    expect(health.find((c) => c.code === "INVARIANT_VIOLATION")).toMatchObject({ count: 1, severity: "critical" });
  });

  it("falha fica registrada e espera o intervalo; o último resultado concluído continua valendo", async () => {
    await brokenCounter();
    await runFinancialInvariantsIfDue(db);
    const spy = vi.spyOn(db, "$transaction").mockRejectedValueOnce(new Error("canceling statement due to statement timeout"));
    try {
      await expect(runFinancialInvariantsIfDue(db, at(INVARIANTS_INTERVAL_MS + 60_000))).rejects.toThrow("statement timeout");
    } finally {
      spy.mockRestore();
    }
    expect((await runs()).map((r) => r.action)).toEqual(["financial_invariants.checked", "financial_invariants.failed"]);
    // A falha conta como tentativa: na chamada seguinte, só o resultado guardado.
    expect(await runFinancialInvariantsIfDue(db, at(INVARIANTS_INTERVAL_MS + 120_000))).toMatchObject({
      ran: false,
      violations: [expect.objectContaining({ code: "RESERVED_COUNTER_MISMATCH", count: 1 })],
    });
  });

  it("a verificação roda numa transação só de leitura com teto por consulta", async () => {
    const seen: { readOnly: string; timeout: string; isolation: string }[] = [];
    const original = db.$transaction.bind(db);
    const spy = vi.spyOn(db, "$transaction").mockImplementation(((fn: (tx: typeof db) => Promise<unknown>, opts: unknown) =>
      original(async (tx) => {
        const result = await fn(tx as typeof db);
        const [row] = await tx.$queryRaw<{ readOnly: string; timeout: string; isolation: string }[]>`
          SELECT current_setting('transaction_read_only') AS "readOnly", current_setting('statement_timeout') AS timeout,
                 current_setting('transaction_isolation') AS isolation`;
        seen.push(row);
        return result;
      }, opts as never)) as never);
    try {
      expect(await checkFinancialInvariants(db)).toEqual([]);
    } finally {
      spy.mockRestore();
    }
    expect(seen).toEqual([{ readOnly: "on", timeout: "30s", isolation: "repeatable read" }]);
    // Fora da transação, a sessão volta ao normal.
    const [after] = await db.$queryRaw<{ timeout: string }[]>`SELECT current_setting('statement_timeout') AS timeout`;
    expect(after.timeout).not.toBe("30s");
  });
});
