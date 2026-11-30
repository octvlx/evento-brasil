"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Ban,
  Building2,
  CalendarDays,
  Flag,
  Globe,
  History,
  LayoutDashboard,
  type LucideIcon,
  Pencil,
  Percent,
  Receipt,
  Repeat,
  ScanLine,
  Settings,
  ShieldCheck,
  Ticket,
  Undo2,
  UserCheck,
  Users,
  Wallet,
} from "lucide-react";
import { cn } from "@/lib/utils";

// Ícones por nome: o servidor passa só texto para este componente de cliente.
const ICONS = {
  dashboard: LayoutDashboard,
  calendar: CalendarDays,
  users: Users,
  wallet: Wallet,
  undo: Undo2,
  ticket: Ticket,
  userCheck: UserCheck,
  settings: Settings,
  building: Building2,
  scan: ScanLine,
  flag: Flag,
  globe: Globe,
  receipt: Receipt,
  ban: Ban,
  repeat: Repeat,
  pencil: Pencil,
  percent: Percent,
  history: History,
  shield: ShieldCheck,
} satisfies Record<string, LucideIcon>;

export type PanelIconName = keyof typeof ICONS;
export interface PanelNavItem {
  href: string;
  label: string;
  icon: PanelIconName;
  /** Título do grupo; itens seguidos com o mesmo grupo ficam juntos. */
  group?: string;
}

/** O item está ativo? A raiz do painel só na própria página; os outros também nas subpáginas. */
export function isPanelItemActive(href: string, root: string, pathname: string) {
  return href === root ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * Menu dos painéis (organizador e admin): ícones, grupos e o item da página atual marcado
 * (aria-current, fundo escuro e barra limão). Com o painel recolhido (desktop), só os ícones
 * ficam visíveis; o nome continua no link para leitores de tela e na dica do mouse.
 */
export function PanelNavLinks({ items, root }: { items: PanelNavItem[]; root: string }) {
  const pathname = usePathname();
  return <PanelNavList items={items} isActive={(href) => isPanelItemActive(href, root, pathname)} />;
}

/** A mesma lista sem destaque (fallback do Suspense enquanto o caminho não está disponível). */
export function PanelNavList({ items, isActive = () => false }: { items: PanelNavItem[]; isActive?: (href: string) => boolean }) {
  return (
    <nav aria-label="Menu do painel" className="flex flex-col gap-0.5">
      {items.map(({ href, label, icon, group }, i) => {
        const active = isActive(href);
        const Icon = ICONS[icon];
        const newGroup = group && group !== items[i - 1]?.group;
        return (
          <div key={href} className="contents">
            {newGroup && (
              <>
                <p className="mt-3 px-3 pb-1 text-[10px] font-bold uppercase tracking-[0.14em] text-muted-foreground lg:group-data-[collapsed=true]/panel:sr-only">{group}</p>
                {/* Recolhido: um fio separa os grupos no lugar do título. */}
                <span className="mx-3 my-2 hidden h-px bg-border lg:group-data-[collapsed=true]/panel:block" aria-hidden />
              </>
            )}
            <Link
              href={href}
              title={label}
              aria-current={active ? "page" : undefined}
              className={cn(
                "group/link relative flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-semibold transition-colors lg:group-data-[collapsed=true]/panel:justify-center lg:group-data-[collapsed=true]/panel:px-0",
                active ? "bg-night text-white shadow-card" : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {active && <span className="absolute inset-y-2 left-0 w-1 rounded-full bg-lime" aria-hidden />}
              <Icon className={cn("size-[18px] shrink-0 transition-colors", active ? "text-lime" : "group-hover/link:text-secondary")} aria-hidden />
              <span className="truncate lg:group-data-[collapsed=true]/panel:sr-only">{label}</span>
            </Link>
          </div>
        );
      })}
    </nav>
  );
}
