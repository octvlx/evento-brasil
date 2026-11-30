import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

const STEPS = ["Ingressos", "Revisão", "Pagamento", "Pronto"] as const;
export type CheckoutStep = (typeof STEPS)[number];

/**
 * Etapas da compra (só indicação, sem links: cada etapa tem as próprias regras de volta).
 * "Pronto" só acontece na página do pedido, depois da confirmação do pagamento pelo servidor.
 */
export function CheckoutSteps({ current, className }: { current: CheckoutStep; className?: string }) {
  const at = STEPS.indexOf(current);
  return (
    <ol aria-label="Etapas da compra" className={cn("flex items-center gap-2 text-xs font-semibold sm:gap-3 sm:text-sm", className)}>
      {STEPS.map((step, i) => {
        const done = i < at;
        const active = i === at;
        return (
          <li key={step} aria-current={active ? "step" : undefined} className="flex min-w-0 items-center gap-2 sm:gap-3">
            <span
              className={cn(
                "grid size-6 shrink-0 place-items-center rounded-full text-[11px] font-extrabold",
                done ? "bg-success text-white" : active ? "bg-night text-lime shadow-card" : "bg-muted text-muted-foreground",
              )}
              aria-hidden
            >
              {done ? <Check className="size-3.5" /> : i + 1}
            </span>
            <span className={cn("truncate", active ? "text-foreground" : "text-muted-foreground", !active && "max-sm:sr-only")}>
              {step}
              {done && <span className="sr-only"> (concluída)</span>}
            </span>
            {i < STEPS.length - 1 && <span className={cn("h-px w-4 shrink-0 sm:w-8", done ? "bg-success" : "bg-border")} aria-hidden />}
          </li>
        );
      })}
    </ol>
  );
}
