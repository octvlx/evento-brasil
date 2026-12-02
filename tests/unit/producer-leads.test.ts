import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ recipients: ["equipe@example.test"], enqueued: [] as { dedupeKey: string; recipient: string; message?: { text: string } }[], rate: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/server/services/ops-health", () => ({ alertRecipients: () => mocks.recipients }));
vi.mock("@/server/email/outbox", () => ({ enqueueEmail: async (_tx: unknown, input: (typeof mocks.enqueued)[number]) => void mocks.enqueued.push(input) }));
vi.mock("@/server/rate-limit", () => ({ rateLimit: mocks.rate }));
vi.mock("@/server/env", () => ({ env: () => ({ APP_URL: "https://ticket24.test" }) }));

import { submitProducerLead } from "@/server/services/producer-leads";

const db = { $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn({}) } as never;
const valid = { name: "Ana Produtora", email: "Ana@Exemplo.com", phone: "(11) 98888-7777", eventKind: "PARTY" as const, volume: "UP_TO_1000" as const, consent: true as const };

describe("captação de produtores", () => {
  beforeEach(() => {
    mocks.recipients = ["equipe@example.test"];
    mocks.enqueued = [];
    mocks.rate.mockReset();
  });

  it("envia um e-mail por destinatário de alerta, com os dados e o consentimento", async () => {
    mocks.recipients = ["a@example.test", "b@example.test"];
    await expect(submitProducerLead(db, valid, "1.2.3.4")).resolves.toEqual({ sent: true });
    expect(mocks.enqueued.map((e) => e.recipient)).toEqual(["a@example.test", "b@example.test"]);
    expect(mocks.enqueued[0].message?.text).toContain("E-mail: ana@exemplo.com");
    expect(mocks.enqueued[0].message?.text).toContain("Telefone: 11988887777");
    expect(mocks.enqueued[0].message?.text).toContain("Consentimento: Autorizou contato");
    expect(mocks.rate).toHaveBeenCalledWith("producer-lead:1.2.3.4", 5, 3_600_000, db);
  });

  it("leva a campanha de origem no e-mail, ou avisa que não há", async () => {
    await submitProducerLead(db, valid, null, undefined, { utmSource: "google", utmMedium: "cpc", utmCampaign: "organizadores-2026-12" });
    expect(mocks.enqueued[0].message?.text).toContain("Origem: google / cpc / organizadores-2026-12");
    mocks.enqueued = [];
    await submitProducerLead(db, valid, null);
    expect(mocks.enqueued[0].message?.text).toContain("Origem: Sem campanha identificada");
  });

  it("sem consentimento não envia", async () => {
    await expect(submitProducerLead(db, { ...valid, consent: false as never }, null)).rejects.toThrow(/autorização de contato/);
    expect(mocks.enqueued).toHaveLength(0);
  });

  it("campo-isca preenchido finge sucesso e não envia nem gasta o limite", async () => {
    await expect(submitProducerLead(db, { ...valid, website: "http://spam" }, null)).resolves.toEqual({ sent: false });
    expect(mocks.enqueued).toHaveLength(0);
    expect(mocks.rate).not.toHaveBeenCalled();
  });

  it("sem destinatário configurado avisa em vez de perder o contato", async () => {
    mocks.recipients = [];
    await expect(submitProducerLead(db, valid, null)).rejects.toThrow(/Central de ajuda/);
  });
});
