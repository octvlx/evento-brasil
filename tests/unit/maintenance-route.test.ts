import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ reconcile: vi.fn(), complete: vi.fn(), email: vi.fn(), health: vi.fn() }));
vi.mock("@/server/db", () => ({ db: {} }));
vi.mock("@/server/env", () => ({ env: () => ({ CRON_SECRET: "unit-test-secret" }) }));
vi.mock("@/server/payments", () => ({ getPaymentAdapter: () => ({}) }));
vi.mock("@/server/services/events", () => ({ completeEndedEvents: mocks.complete }));
vi.mock("@/server/services/orders", () => ({ expireStaleOrders: async () => 0 }));
vi.mock("@/server/services/half-price", () => ({ recordHalfPriceReleases: async () => 0 }));
vi.mock("@/server/services/event-reminders", () => ({ enqueueEventReminders: async () => ({ events: 0, queued: 0 }) }));
vi.mock("@/server/services/checkout-reminders", () => ({ sendCheckoutReminders: async () => ({ queued: 0, skipped: 0 }) }));
vi.mock("@/server/services/transfers", () => ({ expireTicketTransfers: async () => 0 }));
vi.mock("@/server/services/reconciliation", () => ({ reconcilePayments: mocks.reconcile, runFinancialInvariantsIfDue: async () => ({ ran: true, violations: [], checkedAt: null }) }));
vi.mock("@/server/services/retention-purge", () => ({ runRetentionPurgeIfDue: async () => null }));
vi.mock("@/server/services/external-events", () => ({ runExternalSyncIfDue: async () => ({}) }));
vi.mock("@/server/tickets/wallet/passes", () => ({ syncWalletPasses: async () => ({ google: 0, apple: 0, pushes: 0, failed: 0, skipped: 0 }) }));
vi.mock("@/server/services/finance-log", () => ({ financeLog: vi.fn() }));
vi.mock("@/server/email/outbox", () => ({ dispatchEmailOutbox: mocks.email }));
vi.mock("@/server/services/ops-health", () => ({ operationalHealth: mocks.health, raiseOperationalAlerts: async () => ({ problems: 0, queued: 0 }) }));
vi.mock("@/server/services/security-alerts", () => ({ securityAlerts: async () => [], raiseSecurityAlerts: async () => ({ problems: 0, queued: 0 }) }));
vi.mock("@/server/log", () => ({ logEvent: vi.fn() }));
import { POST } from "@/app/api/cron/maintenance/route";

beforeEach(() => {
  mocks.complete.mockReset().mockResolvedValue(0);
  mocks.email.mockReset().mockResolvedValue({ sent: 0 });
  mocks.reconcile.mockReset().mockResolvedValue({ errors: [] });
  mocks.health.mockReset().mockResolvedValue([]);
});

const request = () => new Request("http://localhost/api/cron/maintenance", { method: "POST", headers: { "x-cron-secret": "unit-test-secret" } });

describe("cron: erros parciais de reconciliação", () => {
  it("erro de um pagamento não reprova o cron: 200, segue as etapas e vai para o alerta", async () => {
    const errors = [{ kind: "payment", id: "p1", message: "provider unavailable", since: new Date(0) }];
    mocks.reconcile.mockResolvedValue({ errors });
    const response = await POST(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ failedSteps: [], reconciliation: { errors: 1 } });
    expect(mocks.health).toHaveBeenCalledWith(expect.anything(), expect.any(Date), [], errors);
    expect(mocks.email).toHaveBeenCalledOnce();
  });
  it("etapa quebrada inteira responde 500 e continua as etapas posteriores", async () => {
    mocks.reconcile.mockRejectedValue(new Error("banco fora"));
    const response = await POST(request());
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ failedSteps: ["reconcilePayments"], reconciliation: null });
    expect(mocks.health).toHaveBeenCalledWith(expect.anything(), expect.any(Date), [], []);
    expect(mocks.email).toHaveBeenCalledOnce();
  });
  it("responde 200 sem erros e protege o endpoint", async () => {
    expect((await POST(request())).status).toBe(200);
    mocks.complete.mockClear();
    expect((await POST(new Request("http://localhost/api/cron/maintenance", { method: "POST" }))).status).toBe(403);
    expect(mocks.complete).not.toHaveBeenCalled();
  });
  it("aceita a chamada da Vercel (Authorization: Bearer)", async () => {
    const vercel = new Request("http://localhost/api/cron/maintenance", { method: "POST", headers: { authorization: "Bearer unit-test-secret" } });
    expect((await POST(vercel)).status).toBe(200);
    const wrong = new Request("http://localhost/api/cron/maintenance", { method: "POST", headers: { authorization: "Bearer outro" } });
    expect((await POST(wrong)).status).toBe(403);
  });
});
