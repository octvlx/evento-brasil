"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { ChevronDown, Menu, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { cn } from "@/lib/utils";

// Preferência "menu recolhido" no localStorage, lida como fonte externa (outras abas também).
const PREF_EVENT = "ticket24:painel-pref";

function subscribePanelPref(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(PREF_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(PREF_EVENT, onChange);
  };
}

function readPanelPref(key: string): boolean | null {
  try {
    const v = window.localStorage.getItem(key);
    return v === "1" ? true : v === "0" ? false : null;
  } catch {
    return null;
  }
}

function writePanelPref(key: string, collapsed: boolean) {
  try {
    window.localStorage.setItem(key, collapsed ? "1" : "0");
    window.dispatchEvent(new Event(PREF_EVENT));
  } catch {
    // Armazenamento bloqueado (navegação privada etc.): fica só o estado da página.
  }
}

/**
 * Moldura dos painéis. Desktop (lg): barra lateral fixa que recolhe para uma faixa de ícones
 * (a escolha fica guardada neste navegador, por painel). Celular: um botão
 * "Menu" abre o menu do painel por cima do conteúdo; fecha ao clicar num link dele, com Esc,
 * toque fora ou voltar do navegador. O conteúdo do menu e da página vem do servidor.
 * Sem usePathname: este componente envolve a página inteira, fora de qualquer Suspense
 * (com Cache Components, dado de runtime ali quebra o pré-render).
 */
export function PanelFrame({
  title,
  defaultCollapsed = false,
  sidebar,
  children,
}: {
  title: string;
  defaultCollapsed?: boolean;
  sidebar: React.ReactNode;
  children: React.ReactNode;
}) {
  const id = useId();
  const aside = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  // Preferência de cada painel neste navegador (só conveniência: sem ela vale o padrão).
  const storageKey = `ticket24:painel-recolhido:${title}`;
  const saved = useSyncExternalStore(subscribePanelPref, () => readPanelPref(storageKey), () => null);
  // Sem armazenamento (bloqueado), a escolha vale até recarregar.
  const [fallback, setFallback] = useState<boolean | null>(null);
  const collapsed = saved ?? fallback ?? defaultCollapsed;

  const toggleCollapsed = () => {
    const next = !collapsed;
    setFallback(next);
    writePanelPref(storageKey, next);
  };

  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    const onPointerDown = (e: PointerEvent) => {
      if (aside.current && !aside.current.contains(e.target as Node)) close();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      close();
      aside.current?.querySelector<HTMLButtonElement>("[data-panel-menu-button]")?.focus();
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("popstate", close);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("popstate", close);
    };
  }, [open]);

  return (
    <div
      data-collapsed={collapsed}
      className={cn(
        // Coluna única com mínimo 0 no celular: sem isso, tabelas largas alargam a página toda.
        "group/panel mx-auto grid max-w-7xl grid-cols-[minmax(0,1fr)] gap-6 px-4 py-6 sm:px-6",
        collapsed ? "lg:grid-cols-[64px_minmax(0,1fr)]" : "lg:grid-cols-[240px_minmax(0,1fr)]",
      )}
    >
      <aside ref={aside} className="relative z-30 min-w-0 lg:sticky lg:top-20 lg:self-start">
        {/* Celular: barra compacta com o nome do painel. */}
        <button
          type="button"
          data-panel-menu-button
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((o) => !o)}
          className="flex h-12 w-full items-center gap-3 rounded-2xl border border-border bg-card px-4 text-sm font-semibold shadow-card lg:hidden"
        >
          <Menu className="size-5 text-secondary" aria-hidden />
          <span className="flex-1 text-left">Menu · {title}</span>
          <ChevronDown className={cn("size-4 text-muted-foreground transition", open && "rotate-180")} aria-hidden />
        </button>
        <div
          id={id}
          // Link do menu: fecha (o layout não remonta entre as páginas do painel).
          onClick={(e) => {
            if ((e.target as Element).closest("a[href]")) setOpen(false);
          }}
          className={cn(
            "rounded-3xl border border-border bg-card p-2 shadow-card lg:block",
            open ? "max-lg:absolute max-lg:inset-x-0 max-lg:top-full max-lg:mt-2 max-lg:max-h-[70vh] max-lg:overflow-y-auto max-lg:shadow-lift max-lg:animate-sheet-in" : "max-lg:hidden",
          )}
        >
          <div className="mb-1 flex items-center justify-between gap-2 lg:group-data-[collapsed=true]/panel:justify-center">
            <p className="px-3 py-1 text-xs font-bold uppercase tracking-widest text-secondary lg:group-data-[collapsed=true]/panel:hidden">{title}</p>
            <button
              type="button"
              onClick={toggleCollapsed}
              aria-label={collapsed ? "Expandir menu" : "Recolher menu"}
              aria-expanded={!collapsed}
              aria-controls={id}
              title={collapsed ? "Expandir menu" : "Recolher menu"}
              className="hidden size-9 place-items-center rounded-xl text-muted-foreground transition hover:bg-muted hover:text-foreground lg:grid"
            >
              {collapsed ? <PanelLeftOpen className="size-[18px]" aria-hidden /> : <PanelLeftClose className="size-[18px]" aria-hidden />}
            </button>
          </div>
          {sidebar}
        </div>
      </aside>
      <div className="min-w-0">{children}</div>
    </div>
  );
}
