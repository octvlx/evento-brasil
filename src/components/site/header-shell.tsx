"use client";

import { useEffect, useRef, useState } from "react";

/** Rolagem a partir da qual o header ganha sombra e o fio de luz. */
const SCROLLED_AT = 8;
/** No celular, só some depois de passar do topo da página. */
const HIDE_AFTER = 160;
/** Movimento mínimo (px) para trocar de direção: evita piscar com rolagens trêmulas. */
const DELTA = 6;

/**
 * Estado do header conforme a rolagem: `scrolled` (fundo mais opaco, sombra e fio de luz) e
 * `hidden` (no celular, some ao rolar para baixo e volta ao rolar para cima). A altura não muda:
 * o header ocupa espaço no fluxo, e encolher empurraria a página (CLS).
 * Pura: recebe a rolagem anterior e a atual, devolve o estado novo.
 */
export function nextHeaderState(prev: { y: number; hidden: boolean }, y: number, keepVisible: boolean) {
  const scrolled = y > SCROLLED_AT;
  if (keepVisible || y < HIDE_AFTER) return { y, scrolled, hidden: false };
  if (Math.abs(y - prev.y) < DELTA) return { y: prev.y, scrolled, hidden: prev.hidden };
  return { y, scrolled, hidden: y > prev.y };
}

export function HeaderShell({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const [state, setState] = useState({ scrolled: false, hidden: false });

  useEffect(() => {
    let last = { y: window.scrollY, hidden: false };
    // Direto no evento (o navegador já o limita a um por quadro); o React ignora estado igual.
    const update = () => {
      const el = ref.current;
      // Não some com o foco ou um menu aberto dentro dele (busca, conta).
      const keepVisible = !!el && (el.contains(document.activeElement) || !!el.querySelector("details[open], [data-keep-header]"));
      const next = nextHeaderState(last, window.scrollY, keepVisible);
      last = { y: next.y, hidden: next.hidden };
      setState((s) => (s.scrolled === next.scrolled && s.hidden === next.hidden ? s : { scrolled: next.scrolled, hidden: next.hidden }));
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);

  return (
    <header
      ref={ref}
      data-scrolled={state.scrolled}
      data-hidden={state.hidden}
      onFocusCapture={() => state.hidden && setState((s) => ({ ...s, hidden: false }))}
      // --ring limão: o contorno de foco global (pink) fica abaixo de 4,5:1 sobre a noite.
      className="glass-night group/header [--ring:var(--lime)] sticky top-0 z-40 text-white transition-[translate,box-shadow] duration-300 ease-snappy data-[scrolled=true]:shadow-nav max-md:data-[hidden=true]:-translate-y-full print:hidden"
    >
      {children}
      {/* Fio de luz na base: aparece quando a página rola por baixo do header. */}
      <div className="nav-hairline pointer-events-none absolute inset-x-0 bottom-0 h-px opacity-0 transition-opacity duration-300 group-data-[scrolled=true]/header:opacity-100" aria-hidden />
    </header>
  );
}
