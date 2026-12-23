// Aceite da versão nova dos Termos para organizadores por organização já cadastrada:
// pedido por organização, `org:manage` no servidor e bloqueio só da publicação.
import { createHash } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OrgRole } from "@/generated/prisma/client";
import { submitEventForPublication } from "@/server/services/events";
import { acceptOrganizerTerms, pendingOrganizerTerms, recordAcceptance } from "@/server/services/terms";
import { resolveCheckinAccess } from "@/server/auth/permissions";
import { buyAndPay, db, makeEvent, makeOrg, makeUser, resetDb } from "../support/fixtures";

let currentUser: Awaited<ReturnType<typeof makeUser>> | null = null;
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {} }),
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.7", "user-agent": "vitest-agent" }),
}));
vi.mock("next/cache", () => ({ refresh: () => {} }));
vi.mock("@/server/auth/current", () => ({
  ACTIVE_ORG_COOKIE: "eb_org",
  getCurrentUser: async () => currentUser,
  requireUser: async () => currentUser,
  requireAdmin: async () => currentUser,
  getActiveMembership: async () => ({ active: null, memberships: [] }),
}));
const { acceptOrganizerTermsAction } = await import("@/features/organizer/actions");

const publish = (version: string, publishedAt = new Date(Date.now() - 1000)) =>
  db.termsVersion.create({
    data: { kind: "ORGANIZER", version, textHash: createHash("sha256").update(version).digest("hex"), documentPath: "/termos-organizador", publishedAt },
  });

/** Organização cadastrada na v1, com a v2 já em vigor. */
async function outdated(extraMembers: { userId: string; role: OrgRole }[] = []) {
  const owner = await makeUser();
  await publish("v1", new Date(Date.now() - 86_400_000));
  const org = await makeOrg(owner, { extraMembers });
  await recordAcceptance(db, owner.id, ["ORGANIZER"], { context: "ORGANIZER_SIGNUP", organizationId: org.id });
  expect(await pendingOrganizerTerms(db, org.id)).toBeNull();
  const v2 = await publish("v2");
  return { owner, org, v2 };
}

const v2Rows = (termsVersionId: string) => db.termsAcceptance.findMany({ where: { termsVersionId } });

beforeEach(async () => {
  await resetDb();
  currentUser = null;
});

describe("reaceite dos Termos para organizadores", () => {
  it("versão nova: pede, grava uma vez por organização (IP, agente, auditoria) e não pede de novo", async () => {
    const { owner, org, v2 } = await outdated();
    expect((await pendingOrganizerTerms(db, org.id))?.id).toBe(v2.id);

    currentUser = owner;
    expect(await acceptOrganizerTermsAction(org.id, v2.id)).toMatchObject({ ok: true });
    expect(await acceptOrganizerTermsAction(org.id, v2.id)).toMatchObject({ ok: true });

    const rows = await v2Rows(v2.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: owner.id, organizationId: org.id, context: "REACCEPT", orderId: null, ip: "203.0.113.7", userAgent: "vitest-agent" });
    expect(await pendingOrganizerTerms(db, org.id)).toBeNull();
    const logs = await db.auditLog.findMany({ where: { action: "terms.organizer_accepted" } });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ actorUserId: owner.id, organizationId: org.id, metadata: { version: "v2" } });
  });

  it("sem versão publicada, ou com versão futura, nada fica pendente", async () => {
    const org = await makeOrg(await makeUser());
    expect(await pendingOrganizerTerms(db, org.id)).toBeNull();
    await publish("v9", new Date(Date.now() + 86_400_000));
    expect(await pendingOrganizerTerms(db, org.id)).toBeNull();
  });

  it("papel sem org:manage e quem não é da organização são recusados, sem gravar nada", async () => {
    const roles: OrgRole[] = ["EVENT_MANAGER", "FINANCE", "CHECKIN_STAFF"];
    const members = await Promise.all(roles.map(async (role) => ({ user: await makeUser(), role })));
    const { org, v2 } = await outdated(members.map((m) => ({ userId: m.user.id, role: m.role })));
    for (const user of [...members.map((m) => m.user), await makeUser()]) {
      currentUser = user;
      expect(await acceptOrganizerTermsAction(org.id, v2.id)).toMatchObject({ ok: false, code: "FORBIDDEN" });
    }
    expect(await v2Rows(v2.id)).toHaveLength(0);
    expect((await pendingOrganizerTerms(db, org.id))?.id).toBe(v2.id);
  });

  it("duas organizações do mesmo dono: aceitar por uma não vale para a outra", async () => {
    const { owner, org, v2 } = await outdated();
    const other = await makeOrg(owner);
    await acceptOrganizerTerms(db, owner, org.id, v2.id);
    expect(await pendingOrganizerTerms(db, org.id)).toBeNull();
    expect((await pendingOrganizerTerms(db, other.id))?.id).toBe(v2.id);

    const draft = await makeEvent(other, { status: "DRAFT" });
    await expect(submitEventForPublication(db, owner, draft.id)).rejects.toMatchObject({ code: "TERMS_REQUIRED" });

    await acceptOrganizerTerms(db, owner, other.id, v2.id);
    expect((await v2Rows(v2.id)).map((r) => r.organizationId).sort()).toEqual([org.id, other.id].sort());
  });

  it("dono e administrador ao mesmo tempo: um único aceite", async () => {
    const manager = await makeUser();
    const { owner, org, v2 } = await outdated([{ userId: manager.id, role: "ADMIN" }]);
    const results = await Promise.all([owner, manager, owner, manager].map((u) => acceptOrganizerTerms(db, u, org.id, v2.id)));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await v2Rows(v2.id)).toHaveLength(1);
  });

  it("tela aberta numa versão que já foi substituída: recusa e não registra", async () => {
    const { owner, org, v2 } = await outdated();
    const v3 = await publish("v3", new Date(Date.now() - 500));
    await expect(acceptOrganizerTerms(db, owner, org.id, v2.id)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await db.termsAcceptance.count({ where: { termsVersionId: { in: [v2.id, v3.id] } } })).toBe(0);
  });

  it("bloqueia só a publicação: rascunho não sai até o aceite; venda e portaria do evento no ar seguem", async () => {
    const { owner, org, v2 } = await outdated();
    const live = await makeEvent(org);
    const draft = await makeEvent(org, { status: "DRAFT" });

    await expect(submitEventForPublication(db, owner, draft.id)).rejects.toMatchObject({ code: "TERMS_REQUIRED" });
    expect((await db.event.findUniqueOrThrow({ where: { id: draft.id } })).status).toBe("DRAFT");

    // Evento já publicado: reenviar é idempotente, a venda conclui e a portaria abre.
    await db.organization.update({ where: { id: org.id }, data: { autoPublishEvents: true } });
    expect((await submitEventForPublication(db, owner, live.id)).status).toBe("PUBLISHED");
    const { order } = await buyAndPay(await makeUser(), live.id, [{ ticketTypeId: live.ticketTypes[0].id, quantity: 1 }]);
    expect(await db.issuedTicket.count({ where: { orderId: order.id } })).toBe(1);
    await expect(resolveCheckinAccess(db, owner, live.id)).resolves.toMatchObject({ canSeeAllHistory: true });

    await acceptOrganizerTerms(db, owner, org.id, v2.id);
    expect((await submitEventForPublication(db, owner, draft.id)).status).toBe("PUBLISHED");
  });
});
