// Conversions API do Meta para o Pixel da própria TICKET24 (docs/meta-pixel.md). O cadastro
// de organizador acontece em /organizador/cadastro, onde a CSP não deixa carregar o Pixel
// (RESTRICTED_CSP_SOURCES em next.config.ts): por isso o servidor avisa o Meta.
//
// Só com o aceite do Pixel da TICKET24 (o mesmo do aviso de cookies da home e da Publique
// seu evento). Vai o mínimo para o Meta ligar o cadastro ao clique no anúncio: os cookies
// do próprio Pixel (_fbp, _fbc), o IP e o navegador. Nada de nome, e-mail, telefone ou CPF.
import "server-only";
import { parseConsent, PLATFORM_CONSENT_ID } from "@/lib/ad-tracking";

export const META_GRAPH_VERSION = "v26.0";
const TIMEOUT_MS = 3000;

/** Formato dos cookies do Pixel: fb.<subdomínio>.<timestamp>.<valor>. Outro conteúdo não vai. */
const FB_COOKIE = /^fb\.\d\.\d{10,16}\.[A-Za-z0-9_-]{1,400}$/;

export type MetaServerEvent = {
  eventName: "CompleteRegistration";
  /** Identificador estável (deduplica reenvios no Meta). */
  eventId: string;
  eventSourceUrl: string;
  ip: string | null;
  userAgent: string | null;
  fbp?: string;
  fbc?: string;
};

/** O Pixel da TICKET24 foi aceito neste navegador? `cookieHeader` é o cabeçalho Cookie inteiro. */
export function platformPixelAccepted(cookieHeader: string): boolean {
  return parseConsent(cookieHeader).get(PLATFORM_CONSENT_ID) === "aceito";
}

/** Corpo do POST /{pixel}/events. Sem IP+navegador nem cookie do Pixel, o Meta não liga a nada: null. */
export function buildMetaEventPayload(event: MetaServerEvent, now: Date = new Date()) {
  const fbp = event.fbp && FB_COOKIE.test(event.fbp) ? event.fbp : undefined;
  const fbc = event.fbc && FB_COOKIE.test(event.fbc) ? event.fbc : undefined;
  const ua = event.userAgent?.slice(0, 512) || undefined;
  const ip = ua ? event.ip || undefined : undefined;
  if (!fbp && !fbc && !(ip && ua)) return null;
  return {
    data: [
      {
        event_name: event.eventName,
        event_time: Math.floor(now.getTime() / 1000),
        event_id: event.eventId,
        action_source: "website",
        event_source_url: event.eventSourceUrl,
        user_data: { client_ip_address: ip, client_user_agent: ua, fbp, fbc },
      },
    ],
  };
}

/**
 * Envia o evento. Falha não interrompe nada (o cadastro já foi feito): só registra no log,
 * sem o token. Devolve se o Meta aceitou.
 */
export async function sendMetaServerEvent(
  config: { pixelId: string; accessToken: string; testEventCode?: string },
  event: MetaServerEvent,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  const payload = buildMetaEventPayload(event);
  if (!payload) return false;
  try {
    const res = await fetchImpl(`https://graph.facebook.com/${META_GRAPH_VERSION}/${encodeURIComponent(config.pixelId)}/events`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...payload, ...(config.testEventCode ? { test_event_code: config.testEventCode } : {}), access_token: config.accessToken }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      // A mensagem de erro do Meta (ex.: token inválido) ajuda a diagnosticar; não traz o token.
      const reason = await res
        .json()
        .then((b: { error?: { message?: unknown } }) => (typeof b?.error?.message === "string" ? b.error.message.slice(0, 200) : ""))
        .catch(() => "");
      console.warn(`[meta-capi] ${event.eventName} recusado pelo Meta: HTTP ${res.status}${reason ? ` (${reason})` : ""}`);
    } else if (config.testEventCode) console.info(`[meta-capi] ${event.eventName} enviado com código de teste`);
    return res.ok;
  } catch (err) {
    console.warn(`[meta-capi] ${event.eventName} não enviado: ${err instanceof Error ? err.name : "erro"}`);
    return false;
  }
}
