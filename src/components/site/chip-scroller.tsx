"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Faixa de chips com rolagem lateral: encaixe em cada chip (snap), esmaecimento nas bordas
 * só do lado em que há mais itens, e o chip ativo (aria-current) já visível ao carregar.
 * Os chips (links) vêm do servidor como filhos.
 */
export function ChipScroller({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  const [edges, setEdges] = useState({ start: false, end: false });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => {
      const max = el.scrollWidth - el.clientWidth;
      const next = { start: el.scrollLeft > 4, end: max - el.scrollLeft > 4 };
      setEdges((e) => (e.start === next.start && e.end === next.end ? e : next));
    };
    // Ativo fora da tela: rola só a faixa até ele (sem mexer na rolagem da página).
    const active = el.querySelector<HTMLElement>("[aria-current]");
    if (active && (active.offsetLeft < el.scrollLeft || active.offsetLeft + active.offsetWidth > el.scrollLeft + el.clientWidth)) {
      el.scrollLeft = active.offsetLeft - (el.clientWidth - active.offsetWidth) / 2;
    }
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, []);

  // Máscara: o lado com mais chips esmaece (classes literais para o Tailwind).
  const mask =
    edges.start && edges.end
      ? "[mask-image:linear-gradient(90deg,transparent,#000_2.5rem,#000_calc(100%-2.5rem),transparent)]"
      : edges.end
        ? "[mask-image:linear-gradient(90deg,#000_calc(100%-2.5rem),transparent)]"
        : edges.start
          ? "[mask-image:linear-gradient(90deg,transparent,#000_2.5rem)]"
          : "";

  return (
    <nav ref={ref} aria-label={label} className={cn("scrollbar-none snap-x snap-proximity overflow-x-auto scroll-px-4", mask, className)}>
      {children}
    </nav>
  );
}
