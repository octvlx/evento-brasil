import { Suspense } from "react";
import { PanelShell } from "@/components/site/panel-shell";
import type { PanelNavItem } from "@/components/site/panel-nav";
import { Select } from "@/components/ui/primitives";
import { getActiveMembership, getCurrentUser } from "@/server/auth/current";
import { switchOrganizationAction } from "@/features/organizer/actions";

// Grupos pelo que o organizador faz: o evento em si, o dinheiro e a organização.
const NAV: PanelNavItem[] = [
  { href: "/organizador", label: "Visão geral", icon: "dashboard" },
  { href: "/organizador/eventos", label: "Eventos", icon: "calendar", group: "Eventos" },
  { href: "/organizador/participantes", label: "Participantes", icon: "userCheck", group: "Eventos" },
  { href: "/organizador/cupons", label: "Cupons", icon: "percent", group: "Eventos" },
  { href: "/check-in", label: "Check-in", icon: "scan", group: "Eventos" },
  { href: "/organizador/vendas", label: "Vendas e repasses", icon: "wallet", group: "Vendas e financeiro" },
  { href: "/organizador/reembolsos", label: "Reembolsos", icon: "undo", group: "Vendas e financeiro" },
  { href: "/organizador/equipe", label: "Equipe", icon: "users", group: "Organização" },
  { href: "/organizador/organizacoes", label: "Organizações", icon: "building", group: "Organização" },
  { href: "/organizador/configuracoes", label: "Configurações", icon: "settings", group: "Organização" },
];

export default function OrganizerLayout({ children }: LayoutProps<"/organizador">) {
  return (
    <PanelShell
      title="Organizador"
      nav={NAV}
      aside={
        // Recolhido (só ícones), o seletor de organização some; volta ao expandir.
        <div className="lg:group-data-[collapsed=true]/panel:hidden">
          <Suspense fallback={null}>
            <OrgSwitcher />
          </Suspense>
        </div>
      }
    >
      {children}
    </PanelShell>
  );
}

async function OrgSwitcher() {
  const user = await getCurrentUser();
  if (!user) return null;
  const { active, memberships } = await getActiveMembership(user.id);
  if (memberships.length < 2) return active ? <p className="mb-3 truncate px-3 text-sm font-bold">{active.organization.name}</p> : null;
  return (
    <form action={switchOrganizationAction} className="mb-3 px-1">
      <label className="sr-only" htmlFor="org-switch">
        Organização ativa
      </label>
      <div className="flex gap-1">
        <Select id="org-switch" name="organizationId" defaultValue={active?.organizationId} className="h-9 text-xs">
          {memberships.map((m) => (
            <option key={m.organizationId} value={m.organizationId}>
              {m.organization.name}
            </option>
          ))}
        </Select>
        <button className="rounded-xl bg-muted px-2 text-xs font-semibold">Trocar</button>
      </div>
    </form>
  );
}
