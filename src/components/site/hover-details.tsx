"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";

/**
 * <details> que também abre com o mouse em cima e recolhe ao sair (com uma pequena
 * folga para o mouse atravessar até o menu). Toque e teclado seguem o comportamento
 * nativo: tocar/Enter no resumo abre e fecha. Aberto, fecha com Esc (devolvendo o foco
 * ao resumo), com clique/toque fora dele, quando o foco sai dele pelo teclado, ao clicar
 * num link dele e ao mudar de página (o header não remonta entre páginas).
 * Precisa de Suspense em volta (usePathname é dado de runtime).
 */
export function HoverDetails({ className, children, closeDelayMs = 200 }: { className?: string; children: React.ReactNode; closeDelayMs?: number }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const pointer = useRef<string>("");
  const [open, setOpenState] = useState(false);
  const setOpen = (next: boolean) => {
    if (ref.current) ref.current.open = next;
  };
  const pathname = usePathname();

  useEffect(() => {
    if (ref.current) ref.current.open = false;
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const el = ref.current;
    const onPointerDown = (e: PointerEvent) => {
      if (el && !el.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !el) return;
      setOpen(false);
      el.querySelector("summary")?.focus();
    };
    const onFocusIn = (e: FocusEvent) => {
      // Tab para fora do menu: fecha (diálogos abertos a partir dele ficam em outro lugar).
      if (el && e.target instanceof Node && !el.contains(e.target) && !(e.target as Element).closest?.("dialog")) setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("focusin", onFocusIn);
    };
  }, [open]);

  return (
    <details
      ref={ref}
      className={className}
      onToggle={(e) => setOpenState(e.currentTarget.open)}
      onPointerEnter={(e) => {
        pointer.current = e.pointerType;
        if (e.pointerType !== "mouse") return;
        window.clearTimeout(timer.current);
        setOpen(true);
      }}
      onPointerLeave={(e) => {
        if (e.pointerType !== "mouse") return;
        timer.current = window.setTimeout(() => setOpen(false), closeDelayMs);
      }}
      onPointerDown={(e) => {
        pointer.current = e.pointerType;
      }}
      onClick={(e) => {
        // Link do menu: fecha já (a página nova pode demorar, e o menu não deve ficar por cima).
        if ((e.target as Element).closest("a[href]")) {
          setOpen(false);
          return;
        }
        // Com o mouse o menu já abriu ao passar por cima: o clique no resumo não o fecha.
        const onSummary = (e.target as Element).closest("summary");
        if (onSummary && e.detail > 0 && pointer.current === "mouse") {
          e.preventDefault();
          setOpen(true);
        }
      }}
    >
      {children}
    </details>
  );
}
