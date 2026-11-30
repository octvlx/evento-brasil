"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarDays, Compass, Gift, MapPin, Search, Sparkles } from "lucide-react";
import { SmartEventSearch } from "./smart-event-search";

// Áreas com layout próprio: sem a busca pública no topo.
const HIDDEN = ["/admin", "/organizador", "/checkout", "/check-in", "/pedido"];

/** Evento que abre a busca do celular a partir de outro lugar (o "Buscar" da barra inferior). */
export const OPEN_SEARCH_EVENT = "ticket24:abrir-busca";

export const headerSearchHidden = (pathname: string) => HIDDEN.some((p) => pathname === p || pathname.startsWith(`${p}/`));

/** Campo da busca inteligente no header (desktop), com atalho "/" ou Ctrl/⌘+K. */
export function HeaderSearch() {
  const pathname = usePathname();
  if (headerSearchHidden(pathname)) return null;
  return <SmartEventSearch variant="header" label="Buscar eventos" placeholder={PLACEHOLDER} shortcut className="ml-2 hidden max-w-xl flex-1 md:block lg:ml-6" />;
}

// Atalhos da busca no celular: filtros que já existem em /eventos (nada inventado).
const SHORTCUTS = [
  { href: "/eventos?data=hoje", label: "Hoje", icon: Sparkles },
  { href: "/eventos?data=fim-de-semana", label: "Fim de semana", icon: CalendarDays },
  { href: "/eventos?data=7-dias", label: "Próximos 7 dias", icon: CalendarDays },
  { href: "/eventos?preco=gratis", label: "Gratuitos", icon: Gift },
  { href: "/eventos", label: "Todos os eventos", icon: Compass },
  { href: "/cidades", label: "Por cidade", icon: MapPin },
] as const;

/**
 * Celular: a lupa abre a busca em tela cheia (vidro escuro), com o campo já em foco e
 * atalhos de data e preço. Fecha com "Cancelar", Esc ou ao navegar, e devolve o foco à lupa.
 */
export function HeaderSearchMobile() {
  const pathname = usePathname();
  const [openFor, setOpenFor] = useState<string | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  // Quem abriu a busca (a lupa ou o "Buscar" da barra inferior) recebe o foco de volta.
  const opener = useRef<HTMLElement | null>(null);
  // Fecha sozinho ao mudar de página.
  const open = openFor === pathname && !headerSearchHidden(pathname);

  useEffect(() => {
    const openFromElsewhere = () => {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      setOpenFor(pathname);
    };
    window.addEventListener(OPEN_SEARCH_EVENT, openFromElsewhere);
    return () => window.removeEventListener(OPEN_SEARCH_EVENT, openFromElsewhere);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      // Esc com sugestões abertas fecha só as sugestões (o campo trata e cancela o evento).
      if (e.key === "Escape" && !e.defaultPrevented) setOpenFor(null);
      // Tab circula dentro da busca (diálogo modal): o foco não vai para a página por trás.
      if (e.key === "Tab") {
        const items = document.getElementById("busca-mobile")?.querySelectorAll<HTMLElement>("input, button, a[href]");
        if (!items?.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    const back = opener.current?.isConnected ? opener.current : trigger.current;
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
      back?.focus({ preventScroll: true });
      opener.current = null;
    };
  }, [open]);

  if (headerSearchHidden(pathname)) return null;
  const close = () => setOpenFor(null);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="grid size-10 shrink-0 place-items-center rounded-full text-white/85 transition hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lime md:hidden"
        aria-label="Abrir busca"
        aria-expanded={open}
        aria-controls="busca-mobile"
        onClick={() => setOpenFor(pathname)}
      >
        <Search className="size-5" aria-hidden />
      </button>
      {/* Portal: o vidro do header (backdrop-filter) prenderia um "fixed" dentro dele. */}
      {open &&
        createPortal(
          <div id="busca-mobile" role="dialog" aria-modal="true" aria-label="Buscar eventos" className="fixed inset-0 z-[60] flex flex-col bg-night/95 [--ring:var(--lime)] text-white backdrop-blur-xl animate-fade-in md:hidden">
            {/* z-10: as sugestões abrem por cima dos atalhos (cada bloco animado é uma camada própria). */}
            <div className="relative z-10 flex items-center gap-2 px-3 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] animate-sheet-in">
              <SmartEventSearch variant="header" label="Buscar eventos" placeholder={PLACEHOLDER_SHORT} autoFocus onNavigate={close} className="min-w-0 flex-1" />
              <button type="button" onClick={close} className="h-11 shrink-0 rounded-full px-3 text-sm font-semibold text-white/85 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lime">
                Cancelar
              </button>
            </div>
            <nav aria-label="Atalhos da busca" className="flex-1 overflow-y-auto px-4 pb-8 pt-2 animate-sheet-in">
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-white/50">Explorar rápido</p>
              <ul className="mt-3 grid grid-cols-2 gap-2.5">
                {SHORTCUTS.map(({ href, label, icon: Icon }) => (
                  <li key={href}>
                    <Link
                      href={href}
                      onClick={close}
                      className="flex h-14 items-center gap-2.5 rounded-2xl border border-white/10 bg-white/[0.06] px-3.5 text-sm font-semibold text-white transition hover:border-lime/50 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lime"
                    >
                      <Icon className="size-4 shrink-0 text-lime" aria-hidden />
                      {label}
                    </Link>
                  </li>
                ))}
              </ul>
              <p className="mt-6 text-sm text-white/55">Dica: busque por artista, evento, local ou frase, como &ldquo;rock em São Paulo&rdquo;.</p>
            </nav>
          </div>,
          document.body,
        )}
    </>
  );
}

const PLACEHOLDER = "Buscar eventos, artistas, cidades ou locais...";
const PLACEHOLDER_SHORT = "Artista, evento, cidade...";
