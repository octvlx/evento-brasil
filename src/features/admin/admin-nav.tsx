import { PanelNavLinks, type PanelNavItem } from "@/components/site/panel-nav";
import { ADMIN_NAV, adminHas } from "@/server/auth/admin-roles";
import { getCurrentUser } from "@/server/auth/current";

// Apresentação do menu (ícone e grupo); quem vê cada item continua em ADMIN_NAV (permissões).
const LOOK: Record<string, Pick<PanelNavItem, "icon" | "group">> = {
  "/admin": { icon: "dashboard" },
  "/admin/organizadores": { icon: "building", group: "Moderação" },
  "/admin/eventos": { icon: "calendar", group: "Moderação" },
  "/admin/denuncias": { icon: "flag", group: "Moderação" },
  "/admin/eventos-externos": { icon: "globe", group: "Moderação" },
  "/admin/alteracoes": { icon: "pencil", group: "Moderação" },
  "/admin/pagamentos": { icon: "receipt", group: "Financeiro" },
  "/admin/cancelamentos": { icon: "ban", group: "Financeiro" },
  "/admin/transferencias": { icon: "repeat", group: "Financeiro" },
  "/admin/configuracoes": { icon: "percent", group: "Financeiro" },
  "/admin/usuarios": { icon: "users", group: "Pessoas e auditoria" },
  "/admin/auditoria": { icon: "history", group: "Pessoas e auditoria" },
};
const ORDER = Object.keys(LOOK);

/** Menu do painel só com o que o papel do admin permite (T6). A página revalida. */
export async function AdminNav() {
  const user = await getCurrentUser();
  const items: PanelNavItem[] = ADMIN_NAV.filter((i) => i.perm === null || adminHas(user?.adminRoles, i.perm))
    .map((i) => ({ href: i.href, label: i.label, ...(LOOK[i.href] ?? { icon: "shield" as const }) }))
    // Agrupados: a ordem segue os grupos (itens novos sem aparência vão para o fim).
    .sort((x, y) => (ORDER.indexOf(x.href) + 1 || ORDER.length + 1) - (ORDER.indexOf(y.href) + 1 || ORDER.length + 1));
  return <PanelNavLinks items={items} root="/admin" />;
}
