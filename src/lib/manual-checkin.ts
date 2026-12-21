/** Motivos da entrada sem QR (enum ManualCheckinReason), em ordem de uso na portaria. */
export const MANUAL_CHECKIN_REASONS = ["NO_BATTERY", "NO_PHONE", "APP_PROBLEM", "OTHER"] as const;
export type ManualCheckinReasonValue = (typeof MANUAL_CHECKIN_REASONS)[number];

export const MANUAL_CHECKIN_REASON_LABELS: Record<ManualCheckinReasonValue, string> = {
  NO_PHONE: "Sem celular",
  NO_BATTERY: "Celular sem bateria",
  APP_PROBLEM: "Problema para abrir o ingresso",
  OTHER: "Outro motivo",
};
