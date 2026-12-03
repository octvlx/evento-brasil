// Limitador em memória das rotas públicas de leitura (M4 da auditoria de desempenho):
// conta por chave numa janela fixa, sem tocar no banco.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/db", () => ({ db: {} }));

const { memoryRateLimit } = await import("@/server/rate-limit");

describe("memoryRateLimit", () => {
  it("libera até o limite, recusa depois e recomeça na janela seguinte", () => {
    const t0 = 1_000_000;
    for (let i = 0; i < 3; i++) memoryRateLimit("teste-a", 3, 60_000, t0 + i);
    expect(() => memoryRateLimit("teste-a", 3, 60_000, t0 + 10)).toThrow(expect.objectContaining({ code: "RATE_LIMITED" }));
    // Outra chave não é afetada.
    expect(() => memoryRateLimit("teste-b", 3, 60_000, t0 + 10)).not.toThrow();
    // Janela vencida: conta do zero.
    expect(() => memoryRateLimit("teste-a", 3, 60_000, t0 + 60_000)).not.toThrow();
  });
});
