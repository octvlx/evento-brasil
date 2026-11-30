"use client";

import { useEffect, useState } from "react";
import { ArrowDown } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Celular/tablet: barra de compra fixa acima da navegação inferior, com o menor preço e o
 * atalho para os ingressos. Some quando a área de ingressos (#ingressos) está na tela, para
 * não cobrir o seletor. Só leva até os ingressos: nada de reserva ou pagamento daqui.
 */
export function StickyBuyBar({ caption, price, targetId = "ingressos" }: { caption: string; price: string; targetId?: string }) {
  const [targetVisible, setTargetVisible] = useState(false);

  useEffect(() => {
    // Some também sobre o rodapé, para não cobrir os links dele.
    const targets = [document.getElementById(targetId), document.querySelector("footer")].filter((el): el is HTMLElement => !!el);
    if (!targets.length || typeof IntersectionObserver === "undefined") return;
    const visible = new Set<Element>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) visible.add(e.target);
          else visible.delete(e.target);
        }
        setTargetVisible(visible.size > 0);
      },
      { rootMargin: "0px 0px -20% 0px" },
    );
    for (const t of targets) io.observe(t);
    return () => io.disconnect();
  }, [targetId]);

  return (
    <div
      inert={targetVisible}
      aria-hidden={targetVisible || undefined}
      className={cn(
        "glass-night fixed inset-x-3 bottom-[calc(5.25rem+env(safe-area-inset-bottom))] z-30 flex items-center justify-between gap-3 rounded-2xl border border-white/10 p-2 pl-4 text-white shadow-nav transition duration-300 ease-snappy md:bottom-4 lg:hidden print:hidden [--ring:var(--lime)]",
        targetVisible && "pointer-events-none translate-y-4 opacity-0",
      )}
      data-testid="sticky-buy-bar"
    >
      <span className="min-w-0">
        <span className="block text-xs text-white/70">{caption}</span>
        <span className="block truncate font-extrabold tabular-nums">{price}</span>
      </span>
      <a href={`#${targetId}`} className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-lime px-4 text-sm font-bold text-night transition hover:shadow-glow-lime">
        Ver ingressos <ArrowDown className="size-4" aria-hidden />
      </a>
    </div>
  );
}
