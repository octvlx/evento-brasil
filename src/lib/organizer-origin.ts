// Texto curto da origem de campanha ("google / cpc / organizadores-2026-12 / termo"),
// usado no e-mail do lead e no admin. Aceita o JSON guardado na auditoria (unknown).
const KEYS = ["utmSource", "utmMedium", "utmCampaign", "utmContent", "utmTerm"] as const;

export function describeOrganizerOrigin(origin: unknown): string | null {
  if (!origin || typeof origin !== "object") return null;
  const o = origin as Record<string, unknown>;
  const parts = KEYS.map((k) => o[k]).filter((v): v is string => typeof v === "string" && v.length > 0);
  return parts.length ? parts.join(" / ") : null;
}
