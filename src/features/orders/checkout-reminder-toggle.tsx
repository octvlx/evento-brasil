"use client";

import { useState, useTransition } from "react";
import { BellRing } from "lucide-react";
import { setCheckoutReminderAction } from "./review-actions";

/**
 * Consentimento para o lembrete de compra não concluída (desmarcado por padrão). Salva na
 * hora; se o servidor recusar, volta ao estado anterior e mostra o motivo.
 */
export function CheckoutReminderToggle({ draftId, initial }: { draftId: string; initial: boolean }) {
  const [checked, setChecked] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="mt-4 rounded-xl border border-border bg-muted/50 p-3">
      <label className="flex cursor-pointer items-start gap-2.5 text-sm">
        <input
          type="checkbox"
          className="mt-0.5 size-4 shrink-0 accent-[var(--night)]"
          checked={checked}
          disabled={pending}
          onChange={(e) => {
            const next = e.target.checked;
            setChecked(next);
            setError(null);
            start(async () => {
              const res = await setCheckoutReminderAction(draftId, next);
              if (!res.ok) {
                setChecked(!next);
                setError(res.error);
              }
            });
          }}
          data-testid="checkout-reminder"
        />
        <span>
          <span className="flex items-center gap-1.5 font-semibold">
            <BellRing className="size-4 text-secondary" aria-hidden /> Me lembre por e-mail
          </span>
          <span className="block text-xs text-muted-foreground">Se eu não concluir esta compra, quero receber um único lembrete com o link do evento. Não usamos este pedido para enviar outras mensagens.</span>
        </span>
      </label>
      {error && (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
