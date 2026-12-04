"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Compass, Home, Search, Ticket, UserRound } from "lucide-react";
import { cn } from "@/lib/utils";
import { OPEN_SEARCH_EVENT, headerSearchHidden } from "./header-search";

// Explorar, Buscar e Ingressos a um toque de qualquer página. "Pedidos" saiu da barra: os
// pedidos são o caminho até os ingressos (contam como Ingressos aqui) e seguem no menu da conta.
const ITEMS = [
  { href: "/", label: "Início", icon: Home, match: (p: string) => p === "/" },
  { href: "/eventos", label: "Explorar", icon: Compass, match: (p: string) => p.startsWith("/eventos") || p.startsWith("/cidades") },
  { href: null, label: "Buscar", icon: Search, match: () => false },
  {
    href: "/meus-ingressos",
    label: "Ingressos",
    icon: Ticket,
    match: (p: string) => ["/meus-ingressos", "/ingressos", "/meus-pedidos", "/pedido", "/checkout"].some((r) => p.startsWith(r)),
  },
  { href: "/minha-conta", label: "Conta", icon: UserRound, match: (p: string) => p.startsWith("/minha-conta") || p.startsWith("/entrar") || p.startsWith("/registrar") },
] as const;

/** Índice do item ativo da barra para o caminho (ou -1, sem destaque). */
export function activeNavIndex(pathname: string) {
  return ITEMS.findIndex((i) => i.match(pathname));
}

// Posições literais do indicador (o Tailwind só gera classes escritas no código).
const INDICATOR_X = ["translate-x-0", "translate-x-full", "translate-x-[200%]", "translate-x-[300%]", "translate-x-[400%]"] as const;

/**
 * Barra inferior do celular, no estilo de app: flutuante, em vidro escuro, com uma pílula
 * limão que desliza até o item ativo. "Buscar" abre a busca em tela cheia do header
 * (ou leva a /eventos nas áreas sem a busca pública).
 */
/** Áreas de trabalho (portaria, organizador, admin) têm menu próprio: sem a barra do comprador. */
export function mobileNavHidden(pathname: string) {
  return ["/check-in", "/organizador", "/admin"].some((r) => pathname === r || pathname.startsWith(`${r}/`));
}

export function MobileNav() {
  const pathname = usePathname();
  if (mobileNavHidden(pathname)) return null;
  const active = activeNavIndex(pathname);
  const searchHere = !headerSearchHidden(pathname);
  return (
    <nav
      aria-label="Navegação principal"
      className="glass-night fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-40 rounded-full border border-white/10 p-1.5 shadow-nav [--ring:var(--lime)] md:hidden print:hidden"
    >
      <div className="relative">
        {/* Indicador do item ativo: desliza entre os itens (sem movimento com redução de movimento). */}
        <span
          aria-hidden
          className={cn(
            "absolute inset-y-0 left-0 w-1/5 transition-transform duration-300 ease-snappy",
            active >= 0 ? INDICATOR_X[active] : "opacity-0",
          )}
        >
          <span className="block h-full rounded-full bg-lime shadow-glow-lime" />
        </span>
        <ul className="relative grid grid-cols-5">
          {ITEMS.map(({ href, label, icon: Icon }, i) => {
            const isActive = i === active;
            const itemClass = cn(
              "flex h-12 w-full flex-col items-center justify-center gap-0.5 rounded-full text-[11px] font-semibold transition-colors focus-visible:outline-offset-[-2px]",
              isActive ? "text-night" : "text-white/65 hover:text-white",
            );
            const content = (
              <>
                <Icon className={cn("size-5", isActive && "stroke-[2.4]")} aria-hidden />
                {label}
              </>
            );
            return (
              <li key={label}>
                {href ? (
                  <Link href={href} aria-current={isActive ? "page" : undefined} className={itemClass}>
                    {content}
                  </Link>
                ) : searchHere ? (
                  <button type="button" className={itemClass} aria-haspopup="dialog" onClick={() => window.dispatchEvent(new Event(OPEN_SEARCH_EVENT))}>
                    {content}
                  </button>
                ) : (
                  <Link href="/eventos" className={itemClass}>
                    {content}
                  </Link>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </nav>
  );
}
