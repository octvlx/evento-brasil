"use client";

// Filtros de /eventos. No celular ficam recolhidos atrás de um botão, para o primeiro
// evento aparecer logo; a partir do sm, sempre abertos.
import { useId, useState, type ReactNode } from "react";
import { ChevronDown, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** `active`: quantos filtros estão aplicados (aparece no botão). */
export function FiltersForm({ active, children }: { active: number; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="mt-4 sm:mt-6">
      <Button type="button" variant="outline" className="w-full sm:hidden" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)} data-testid="toggle-filters">
        <SlidersHorizontal aria-hidden /> Filtros e ordem{active > 0 && ` (${active})`}
        <ChevronDown className={cn("transition-transform", open && "rotate-180")} aria-hidden />
      </Button>
      <form
        id={id}
        aria-label="Filtros"
        className={cn(
          "mt-3 gap-3 rounded-2xl border border-border bg-card p-4 sm:mt-0 sm:grid sm:grid-cols-2 lg:grid-cols-[1.3fr_1.2fr_1.1fr_1.1fr_1.1fr_auto]",
          open ? "grid" : "hidden",
        )}
      >
        {children}
      </form>
    </div>
  );
}
