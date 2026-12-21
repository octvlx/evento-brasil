/** Modo do QR de entrada do evento (Event.qrMode). */
export type QrMode = "DYNAMIC" | "STATIC";

export const QR_MODE_LABELS: Record<QrMode, string> = {
  DYNAMIC: "QR dinâmico no celular (recomendado)",
  STATIC: "PDF com QR fixo",
};

/**
 * Mudança do modo do QR com ingressos vendidos ou reservados: só para o lado que favorece o
 * comprador (DYNAMIC → STATIC). STATIC → DYNAMIC faria os PDFs já impressos pararem de
 * valer. Devolve a mensagem do erro, ou null quando a mudança pode ser feita.
 */
export function qrModeChangeError(current: QrMode, next: QrMode, committed: number): string | null {
  if (current === next || committed === 0) return null;
  if (current === "STATIC" && next === "DYNAMIC")
    return "Já há ingressos vendidos ou reservados com o PDF de QR fixo: o evento não pode voltar para o QR dinâmico, senão os PDFs impressos deixam de valer.";
  return null;
}
