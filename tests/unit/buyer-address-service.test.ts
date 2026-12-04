import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/server/db";
import type { Actor } from "@/server/auth/permissions";
import { getBuyerAddress, saveBuyerAddress } from "@/server/services/buyer-profile";

const actor = { id: "user-1", platformRole: "USER", status: "ACTIVE" } as Actor;
const input = { postalCode: "01310-930", street: "Avenida Paulista", number: "1000", complement: "", district: "Bela Vista", city: "São Paulo", state: "SP" };
const stored = { userId: "user-1", postalCode: "01310930", street: "Avenida Paulista", number: "1000", complement: null, district: "Bela Vista", city: "São Paulo", state: "SP" };

// Banco falso: registra o que o serviço pede, sem PostgreSQL.
function fakeDb(address: typeof stored | null = null) {
  const tx = {
    userAddress: { upsert: vi.fn().mockResolvedValue(stored) },
    auditLog: { create: vi.fn().mockResolvedValue({}) },
  };
  const db = {
    userAddress: { findUnique: vi.fn().mockResolvedValue(address) },
    user: { findUniqueOrThrow: vi.fn().mockResolvedValue({ name: "Clara", email: "c@test.local", emailVerifiedAt: null, cpfEncrypted: null, cpfHash: null, cpfLast2: null, birthDate: null, address: stored }) },
    $transaction: vi.fn(async (fn: (client: typeof tx) => unknown) => fn(tx)),
  };
  return { db: db as unknown as Db, raw: db, tx };
}

describe("endereço do comprador (Minha conta e checkout)", () => {
  it("lê só o endereço do próprio usuário e devolve null quando não há cadastro", async () => {
    const empty = fakeDb(null);
    expect(await getBuyerAddress(empty.db, actor)).toBeNull();
    expect(empty.raw.userAddress.findUnique).toHaveBeenCalledWith({ where: { userId: "user-1" } });
    const saved = fakeDb(stored);
    expect(await getBuyerAddress(saved.db, actor)).toEqual({ postalCode: "01310930", street: "Avenida Paulista", number: "1000", complement: "", district: "Bela Vista", city: "São Paulo", state: "SP" });
  });

  it("cadastra ou altera (upsert) apenas o endereço do usuário logado, normalizado, com auditoria", async () => {
    const { db, tx } = fakeDb();
    const profile = await saveBuyerAddress(db, actor, { ...input, userId: "outra-pessoa" });
    const call = tx.userAddress.upsert.mock.calls[0][0];
    expect(call.where).toEqual({ userId: "user-1" });
    expect(call.create).toMatchObject({ userId: "user-1", postalCode: "01310930", complement: null });
    expect(call.update).not.toHaveProperty("userId");
    expect(tx.auditLog.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: "buyer.address_updated", entityId: "user-1" }) });
    expect(profile.address).toMatchObject({ street: "Avenida Paulista", number: "1000" });
  });

  it("recusa endereço inválido e conta suspensa sem tocar no banco", async () => {
    const { db, raw, tx } = fakeDb();
    await expect(saveBuyerAddress(db, actor, { ...input, state: "XX" })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(saveBuyerAddress(db, actor, { ...input, number: " " })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(saveBuyerAddress(db, { ...actor, status: "SUSPENDED" }, input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(getBuyerAddress(db, { ...actor, status: "SUSPENDED" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(tx.userAddress.upsert).not.toHaveBeenCalled();
    expect(raw.userAddress.findUnique).not.toHaveBeenCalled();
  });
});
