import Link from "next/link";
import { cn } from "@/lib/utils";
import { ChipScroller } from "./chip-scroller";

export function CategoryChips({
  categories,
  active,
  hrefFor,
  tone = "default",
  compact = false,
}: {
  categories: { slug: string; name: string }[];
  active?: string;
  hrefFor: (slug?: string) => string;
  tone?: "default" | "hero";
  /** Uma linha só (rolagem lateral) e chips menores: a busca compacta da home. */
  compact?: boolean;
}) {
  const base = cn(
    "shrink-0 snap-start rounded-full font-semibold transition focus-visible:outline-offset-2",
    compact ? "px-3.5 py-1.5 text-xs" : "px-4 py-2 text-sm",
  );
  // Ativo com contraste forte: limão sobre a noite (hero) ou noite sobre o claro.
  const styles =
    tone === "hero"
      ? { on: "bg-lime text-night shadow-glow-lime", off: "bg-white/10 text-white/85 ring-1 ring-white/20 hover:bg-white/20 hover:text-white" }
      : { on: "bg-night text-white shadow-card", off: "bg-muted text-foreground hover:bg-border" };
  const chip = (href: string, label: string, isActive: boolean) => (
    <Link key={href} href={href} className={cn(base, isActive ? styles.on : styles.off)} aria-current={isActive ? "page" : undefined}>
      {label}
    </Link>
  );
  return (
    <ChipScroller label="Categorias" className={cn("-mx-4 sm:mx-0", !compact && "sm:overflow-visible")}>
      {/* py: espaço para o brilho e o anel de foco não serem cortados pela rolagem. */}
      <div className={cn("flex w-max gap-2 px-4 py-1.5 sm:px-0", !compact && "sm:w-auto sm:flex-wrap")}>
        {chip(hrefFor(), "Todos", !active)}
        {categories.map((c) => chip(hrefFor(c.slug), c.name, active === c.slug))}
      </div>
    </ChipScroller>
  );
}
