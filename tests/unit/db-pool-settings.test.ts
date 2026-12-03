// Pool do pg com tamanho e espera definidos (B5 da auditoria de desempenho).
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/generated/prisma/client", () => ({ PrismaClient: class {} }));

const { poolSettings } = await import("@/server/db");

describe("poolSettings", () => {
  it("padrão de 10 conexões e espera de 15 s", () => {
    expect(poolSettings(undefined)).toEqual({ max: 10, connectionTimeoutMillis: 15_000 });
  });
  it("DATABASE_POOL_MAX válido muda o teto; inválido volta ao padrão", () => {
    expect(poolSettings("25").max).toBe(25);
    for (const bad of ["0", "-3", "abc", "2.5", "1000", ""]) expect(poolSettings(bad).max).toBe(10);
  });
});
