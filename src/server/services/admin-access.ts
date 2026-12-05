import "server-only";
import type { Db, Tx } from "../db";
import { TX_OPTIONS } from "../db";
import { audit } from "../audit";
import { AppError, forbidden, invalidState, notFound } from "../errors";
import { ADMIN_ROLES, adminHas } from "../auth/admin-roles";
import { type Actor, assertAdminPermission } from "../auth/permissions";
import { assertCurrentTotp } from "./two-factor";

// Acesso ao painel admin dado e tirado pelo superadmin em /admin/usuarios. O primeiro
// superadmin continua vindo do admin:promote (admin-bootstrap.ts); daqui em diante, tudo
// pelo painel, com o código do autenticador de quem decide e registro na auditoria.

/** Papéis válidos, sem repetição e ao menos um. */
export function parseAdminRoles(roles: readonly string[]) {
  const next = ADMIN_ROLES.filter((r) => roles.includes(r));
  if (next.length !== new Set(roles).size) throw new AppError("VALIDATION", "Papel de administrador inválido.");
  if (!next.length) throw new AppError("VALIDATION", "Escolha ao menos um papel.");
  return next;
}

/**
 * Trava quem decide e a conta alvo (em ordem de id: duas decisões cruzadas não se
 * bloqueiam) e confere de novo, já sob a trava, que quem decide ainda gerencia admins.
 * Sem isso, dois superadmins tirando o acesso um do outro ao mesmo tempo deixariam a
 * plataforma sem nenhum.
 */
export async function lockManagerAndTarget(tx: Tx, admin: Actor, userId: string) {
  await tx.$queryRaw`SELECT id FROM "User" WHERE id IN (${admin.id}, ${userId}) ORDER BY id FOR UPDATE`;
  const manager = await tx.user.findUnique({ where: { id: admin.id }, select: { status: true, platformRole: true, adminRoles: true, anonymizedAt: true } });
  if (!manager || manager.status !== "ACTIVE" || manager.anonymizedAt || manager.platformRole !== "ADMIN" || !adminHas(manager.adminRoles, "admins:manage"))
    throw forbidden("Só um super admin pode gerenciar administradores.");
  const target = await tx.user.findUnique({
    where: { id: userId },
    select: { platformRole: true, adminRoles: true, status: true, anonymizedAt: true, emailVerifiedAt: true, isDemoAccount: true },
  });
  if (!target) throw notFound("Usuário não encontrado.");
  return target;
}

async function assertManagerCode(db: Db, admin: Actor, adminCode: string, now: Date) {
  const account = await db.user.findUniqueOrThrow({ where: { id: admin.id }, select: { totpEnabledAt: true } });
  if (!account.totpEnabledAt) throw forbidden("Ative a sua verificação em duas etapas antes de gerenciar administradores.");
  await assertCurrentTotp(db, admin.id, adminCode, now);
}

/** Conta comum vira admin com os papéis escolhidos. Exige o código do autenticador de quem decide. */
export async function grantAdminAccess(db: Db, admin: Actor, userId: string, input: { roles: readonly string[]; adminCode: string }, now = new Date()) {
  assertAdminPermission(admin, "admins:manage");
  if (userId === admin.id) throw new AppError("VALIDATION", "Você não pode alterar o próprio acesso.");
  const roles = parseAdminRoles(input.roles);
  await assertManagerCode(db, admin, input.adminCode, now);
  return db.$transaction(async (tx) => {
    const target = await lockManagerAndTarget(tx, admin, userId);
    if (target.platformRole === "ADMIN") throw invalidState("Esta conta já é de administrador; altere os papéis.");
    if (target.anonymizedAt) throw invalidState("Esta conta foi excluída.");
    if (target.isDemoAccount) throw invalidState("Contas de demonstração não podem ser administradoras.");
    if (target.status !== "ACTIVE") throw invalidState("A conta está suspensa. Reative antes de dar acesso de administrador.");
    if (!target.emailVerifiedAt) throw invalidState("A pessoa precisa confirmar o e-mail antes de virar administradora.");
    await tx.user.update({ where: { id: userId }, data: { platformRole: "ADMIN", adminRoles: roles } });
    await audit(tx, {
      actorUserId: admin.id,
      action: "admin.access_granted",
      entityType: "User",
      entityId: userId,
      metadata: { before: { platformRole: target.platformRole, adminRoles: target.adminRoles }, after: { platformRole: "ADMIN", adminRoles: roles } },
    });
    return roles;
  }, TX_OPTIONS);
}

/**
 * Admin volta a ser conta comum (pedidos, ingressos e organizações continuam). Vale na
 * próxima requisição da pessoa: a sessão lê o papel a cada vez. Exige o código de quem decide.
 */
export async function revokeAdminAccess(db: Db, admin: Actor, userId: string, input: { adminCode: string }, now = new Date()) {
  assertAdminPermission(admin, "admins:manage");
  if (userId === admin.id) throw new AppError("VALIDATION", "Você não pode alterar o próprio acesso.");
  await assertManagerCode(db, admin, input.adminCode, now);
  return db.$transaction(async (tx) => {
    const target = await lockManagerAndTarget(tx, admin, userId);
    if (target.platformRole !== "ADMIN") throw invalidState("Esta conta não é de administrador.");
    await tx.user.update({ where: { id: userId }, data: { platformRole: "USER", adminRoles: [] } });
    await audit(tx, {
      actorUserId: admin.id,
      action: "admin.access_revoked",
      entityType: "User",
      entityId: userId,
      metadata: { before: { platformRole: "ADMIN", adminRoles: target.adminRoles }, after: { platformRole: "USER", adminRoles: [] } },
    });
  }, TX_OPTIONS);
}
