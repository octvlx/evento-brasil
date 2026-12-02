// Origem de campanha dos organizadores: de qual anúncio (utm_*) veio quem pediu contato ou
// cadastrou uma organização. Cookie primário próprio, separado do de atribuição de vendas
// (eb_attr), para uma campanha da plataforma nunca ir parar nos pedidos de um evento.
// Guarda só os códigos de campanha, nada pessoal; último clique vence.
import "server-only";
import { cookies } from "next/headers";
import { decodeAttribution, encodeAttribution, utmsFromParams, type Attribution } from "@/features/orders/attribution";
import { isProduction } from "@/server/env";

export const ORGANIZER_ORIGIN_COOKIE = "eb_org_origin";
const MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

export type OrganizerOrigin = Omit<Attribution, "trackingLinkId">;

/** Grava os utm_* soltos da URL; sem nenhum, não mexe no cookie. */
export async function saveOrganizerOrigin(params: Record<string, string>): Promise<void> {
  const utms = utmsFromParams(params);
  if (!utms) return;
  (await cookies()).set(ORGANIZER_ORIGIN_COOKIE, encodeAttribution(utms), {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    secure: isProduction(),
    maxAge: MAX_AGE_SECONDS,
  });
}

export async function readOrganizerOrigin(): Promise<OrganizerOrigin | undefined> {
  const a = decodeAttribution((await cookies()).get(ORGANIZER_ORIGIN_COOKIE)?.value);
  if (!a) return undefined;
  // Link rastreado é coisa de evento: aqui só valem os UTMs.
  const utms: OrganizerOrigin = Object.fromEntries(Object.entries(a).filter(([k]) => k !== "trackingLinkId"));
  return Object.keys(utms).length ? utms : undefined;
}
