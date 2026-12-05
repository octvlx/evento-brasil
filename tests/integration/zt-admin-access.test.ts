// Acesso ao painel admin dado e tirado pelo superadmin (/admin/usuarios): código do
// autenticador de quem decide, auditoria, e nunca a plataforma sem superadmin.
import { beforeEach, describe, expect, it } from "vitest";
import type { AdminRole } from "@/generated/prisma/client";
import { createSession, resolveSession } from "@/server/auth/sessions";
import { totpCode, totpStep } from "@/server/auth/totp";
import { grantAdminAccess, revokeAdminAccess } from "@/server/services/admin-access";
import { confirmTotpEnrollment, startTotpEnrollment } from "@/server/services/two-factor";
import { setAdminRoles } from "@/server/services/users";
import { db, makeUser, resetDb } from "../support/fixtures";

beforeEach(resetDb);

const T0 = new Date();
let tick = 0;
/** Um instante novo a cada chamada (o código do autenticador vale uma vez por janela de 30 s). */
const next = () => new Date(T0.getTime() + ++tick * 30_000);

/** Admin com 2FA ativo; `code(when)` gera o código daquele instante. */
async function adminWith(roles: AdminRole[] = ["SUPER_ADMIN"]) {
  const created = await makeUser({ admin: true });
  await db.user.update({ where: { id: created.id }, data: { adminRoles: roles } });
  const { secret } = await startTotpEnrollment(db, created.id, T0);
  await confirmTotpEnrollment(db, created.id, totpCode(secret, totpStep(T0)), null, T0);
  const user = await db.user.findUniqueOrThrow({ where: { id: created.id } });
  return { user, code: (when: Date) => totpCode(secret, totpStep(when)) };
}

const verified = async () => {
  const u = await makeUser();
  return db.user.update({ where: { id: u.id }, data: { emailVerifiedAt: new Date() } });
};

describe("tornar administrador", () => {
  it("superadmin dá acesso com papéis; vale na sessão aberta e fica na auditoria", async () => {
    const boss = await adminWith();
    const person = await verified();
    const session = await createSession(db, person.id);
    const when = next();
    await grantAdminAccess(db, boss.user, person.id, { roles: ["SUPER_ADMIN"], adminCode: boss.code(when) }, when);

    const after = await resolveSession(db, session.token);
    expect(after?.user.platformRole).toBe("ADMIN");
    expect(after?.user.adminRoles).toEqual(["SUPER_ADMIN"]);
    const log = await db.auditLog.findFirstOrThrow({ where: { action: "admin.access_granted", entityId: person.id } });
    expect(log.actorUserId).toBe(boss.user.id);
    expect(log.metadata).toEqual({ before: { platformRole: "USER", adminRoles: [] }, after: { platformRole: "ADMIN", adminRoles: ["SUPER_ADMIN"] } });
  });

  it("recusa: quem não é superadmin, código errado, sem 2FA, a própria conta, sem papel", async () => {
    const boss = await adminWith();
    const finance = await adminWith(["FINANCE"]);
    const no2fa = await makeUser({ admin: true });
    const person = await verified();
    const ok = (when: Date) => ({ roles: ["SUPPORT"], adminCode: boss.code(when) });

    let when = next();
    await expect(grantAdminAccess(db, finance.user, person.id, { roles: ["SUPPORT"], adminCode: finance.code(when) }, when)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(grantAdminAccess(db, no2fa, person.id, { roles: ["SUPPORT"], adminCode: "123456" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    when = next();
    await expect(grantAdminAccess(db, boss.user, person.id, { roles: ["SUPPORT"], adminCode: "000000" }, when)).rejects.toMatchObject({ code: "VALIDATION" });
    when = next();
    await expect(grantAdminAccess(db, boss.user, boss.user.id, ok(when), when)).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(grantAdminAccess(db, boss.user, person.id, { roles: [], adminCode: boss.code(when) }, when)).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(grantAdminAccess(db, boss.user, person.id, { roles: ["DONO"], adminCode: boss.code(when) }, when)).rejects.toMatchObject({ code: "VALIDATION" });

    expect((await db.user.findUniqueOrThrow({ where: { id: person.id } })).platformRole).toBe("USER");
    expect(await db.auditLog.count({ where: { action: "admin.access_granted" } })).toBe(0);
  });

  it("recusa conta sem e-mail confirmado, suspensa, de demonstração ou que já é admin", async () => {
    const boss = await adminWith();
    const unverified = await makeUser();
    const suspended = await db.user.update({ where: { id: (await verified()).id }, data: { status: "SUSPENDED" } });
    const demo = await db.user.update({ where: { id: (await verified()).id }, data: { isDemoAccount: true } });
    const other = await adminWith(["SUPPORT"]);
    for (const [target, msg] of [
      [unverified.id, "confirmar o e-mail"],
      [suspended.id, "suspensa"],
      [demo.id, "demonstração"],
      [other.user.id, "já é de administrador"],
    ] as const) {
      const when = next();
      await expect(grantAdminAccess(db, boss.user, target, { roles: ["SUPPORT"], adminCode: boss.code(when) }, when)).rejects.toThrow(msg);
    }
  });
});

describe("remover acesso de admin", () => {
  it("vira conta comum na sessão aberta, sem perder a conta, e fica na auditoria", async () => {
    const boss = await adminWith();
    const other = await adminWith(["FINANCE", "SUPPORT"]);
    const session = await createSession(db, other.user.id);
    // Sessão de quem tem 2FA nasce pendente; aqui, já passou pelo código.
    await db.session.updateMany({ where: { userId: other.user.id }, data: { mfaPending: false } });
    const when = next();
    await revokeAdminAccess(db, boss.user, other.user.id, { adminCode: boss.code(when) }, when);

    const after = await resolveSession(db, session.token);
    expect(after?.user.platformRole).toBe("USER");
    expect(after?.user.adminRoles).toEqual([]);
    const log = await db.auditLog.findFirstOrThrow({ where: { action: "admin.access_revoked", entityId: other.user.id } });
    expect(log.metadata).toEqual({ before: { platformRole: "ADMIN", adminRoles: ["FINANCE", "SUPPORT"] }, after: { platformRole: "USER", adminRoles: [] } });
  });

  it("recusa a própria conta e conta que não é admin", async () => {
    const boss = await adminWith();
    const customer = await verified();
    let when = next();
    await expect(revokeAdminAccess(db, boss.user, boss.user.id, { adminCode: boss.code(when) }, when)).rejects.toMatchObject({ code: "VALIDATION" });
    when = next();
    await expect(revokeAdminAccess(db, boss.user, customer.id, { adminCode: boss.code(when) }, when)).rejects.toMatchObject({ code: "INVALID_STATE" });
  });

  it("superadmin que já perdeu o acesso não age com a sessão antiga", async () => {
    const a = await adminWith();
    const b = await adminWith();
    const victim = await adminWith(["SUPPORT"]);
    let when = next();
    await revokeAdminAccess(db, a.user, b.user.id, { adminCode: a.code(when) }, when);
    // `b.user` é o objeto da sessão de antes: ainda diz SUPER_ADMIN, mas o banco não.
    when = next();
    await expect(revokeAdminAccess(db, b.user, victim.user.id, { adminCode: b.code(when) }, when)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(setAdminRoles(db, b.user, victim.user.id, ["FINANCE"])).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect((await db.user.findUniqueOrThrow({ where: { id: victim.user.id } })).adminRoles).toEqual(["SUPPORT"]);
  });

  it("dois superadmins removendo um ao outro ao mesmo tempo: sobra pelo menos um", async () => {
    const a = await adminWith();
    const b = await adminWith();
    const when = next();
    const results = await Promise.allSettled([
      revokeAdminAccess(db, a.user, b.user.id, { adminCode: a.code(when) }, when),
      revokeAdminAccess(db, b.user, a.user.id, { adminCode: b.code(when) }, when),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const supers = await db.user.count({ where: { platformRole: "ADMIN", adminRoles: { has: "SUPER_ADMIN" } } });
    expect(supers).toBe(1);
  });

  it("dois superadmins tirando o papel um do outro ao mesmo tempo: sobra pelo menos um", async () => {
    const a = await adminWith();
    const b = await adminWith();
    const results = await Promise.allSettled([setAdminRoles(db, a.user, b.user.id, ["SUPPORT"]), setAdminRoles(db, b.user, a.user.id, ["SUPPORT"])]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.user.count({ where: { platformRole: "ADMIN", adminRoles: { has: "SUPER_ADMIN" } } })).toBe(1);
  });
});
