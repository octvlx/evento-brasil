"use client";

import { CalendarClock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { isValidLocalDateTime } from "@/lib/datetime";

/**
 * Atalho "Até o fim do evento" para o campo "Fim das vendas".
 *
 * `eventEndLocal` e o campo de destino usam o mesmo formato "AAAA-MM-DDTHH:mm" no
 * horário local do evento, então copiar o valor já respeita o fuso do evento.
 * Sem término válido, o botão fica desabilitado e a dica diz por quê.
 */
export function SalesUntilEventEndButton({
  id,
  eventEndLocal,
  onPick,
  missingHint = "Informe o término do evento na etapa 2 (Data e localização) para usar este atalho.",
}: {
  id: string;
  eventEndLocal: string | undefined;
  onPick: (value: string) => void;
  missingHint?: string;
}) {
  const end = eventEndLocal ?? "";
  const ready = isValidLocalDateTime(end);
  const hintId = `${id}-until-end-hint`;
  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
      <Button type="button" variant="outline" size="sm" id={`${id}-until-end`} disabled={!ready} aria-describedby={ready ? undefined : hintId} onClick={() => onPick(end)}>
        <CalendarClock aria-hidden /> Até o fim do evento
      </Button>
      {!ready && (
        <span id={hintId} className="text-xs text-muted-foreground">
          {missingHint}
        </span>
      )}
    </div>
  );
}
