"use client";

// Medição de anúncios do organizador (Meta Pixel, Google Analytics 4, Google Ads) nas
// páginas do evento, do pagamento e do pedido. Nada carrega sem o aceite do comprador
// (LGPD): sem escolha, aparece o aviso; recusado, nada é carregado. Os scripts vêm só
// de connect.facebook.net e www.googletagmanager.com (CSP em next.config.ts). Nenhum
// dado pessoal é enviado: só o id do evento, o valor e o código do pedido.
//
// Os scripts rodam na nossa origem e leem a página. Por isso, antes de carregá-los:
// - a URL fica só com o caminho e os utm_* (`trackerSafeUrl`): a volta do Checkout Pro
//   traz payment_id, external_reference (= nosso Payment.id) e outros dados do pagamento,
//   que o Meta (parâmetro `dl`) e o Google (`page_location`) enviariam junto;
// - o Meta não faz configuração automática (`autoConfig` desligado: sem eventos automáticos
//   de cliques e textos de botões nem leitura de metadados da página) e não registra sozinho
//   as navegações seguintes do site (`disablePushState`).
import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { CONSENT_COOKIE, CONSENT_MAX_AGE, hasAdTracking, parseConsent, PLATFORM_CONSENT_ID, type AdTrackingIds, type ConsentChoice } from "@/lib/ad-tracking";

export { parseConsent };

export type AdStage =
  | { kind: "view"; eventId: string; valueCents: number | null }
  | { kind: "checkout"; eventId: string; valueCents: number }
  | { kind: "purchase"; eventId: string; orderId: string; publicCode: string; valueCents: number };

type Fn = ((...args: unknown[]) => void) & Record<string, unknown>;
declare global {
  interface Window {
    fbq?: Fn;
    _fbq?: Fn;
    gtag?: (...args: unknown[]) => void;
    dataLayer?: unknown[];
  }
}

// A escolha é POR ORGANIZADOR (LGPD art. 8º, §4º: autorização genérica é nula): o aviso
// fala do organizador "deste evento", e aceitar num evento não libera os pixels de outro.
// Cookie: "<organizationId>:a.<organizationId>:r…" (a = aceito, r = recusado). O formato
// antigo, global ("aceito"/"recusado"), é ignorado: o aviso aparece de novo.
const CHOICE_CODE: Record<ConsentChoice, string> = { aceito: "a", recusado: "r" };
const ORG_ID = /^[A-Za-z0-9_-]{1,40}$/;
/** Organizadores lembrados no cookie (os mais recentes); mantém o cookie pequeno. */
export const MAX_CONSENT_ENTRIES = 30;

/** Escolha do comprador para a medição de um organizador (null = ainda não escolheu). */
export function readConsent(organizationId: string, cookie = typeof document === "undefined" ? "" : document.cookie): ConsentChoice | null {
  return parseConsent(cookie).get(organizationId) ?? null;
}

/** Novo valor do cookie com a escolha deste organizador (sem mexer nas dos outros). */
export function consentCookieValue(cookie: string, organizationId: string, choice: ConsentChoice): string {
  const choices = parseConsent(cookie);
  choices.delete(organizationId);
  if (ORG_ID.test(organizationId)) choices.set(organizationId, choice);
  return [...choices].slice(-MAX_CONSENT_ENTRIES).map(([id, c]) => `${id}:${CHOICE_CODE[c]}`).join(".");
}

const CONSENT_EVENT = "eb-consent";

function writeConsent(organizationId: string, choice: ConsentChoice) {
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${CONSENT_COOKIE}=${consentCookieValue(document.cookie, organizationId, choice)}; Path=/; Max-Age=${CONSENT_MAX_AGE}; SameSite=Lax${secure}`;
  window.dispatchEvent(new Event(CONSENT_EVENT));
}

const subscribe = (cb: () => void) => {
  window.addEventListener(CONSENT_EVENT, cb);
  return () => window.removeEventListener(CONSENT_EVENT, cb);
};
// No servidor (e na hidratação) a escolha é desconhecida: nem aviso nem medição.
const useConsent = (organizationId: string) =>
  useSyncExternalStore<ConsentChoice | null | "desconhecido">(subscribe, () => readConsent(organizationId), () => "desconhecido");

/** Parâmetros de campanha do organizador: os únicos que os medidores podem ver na URL. */
const CAMPAIGN_PARAM = /^utm_(source|medium|campaign|term|content)$/;

/**
 * URL que os medidores podem ver: origem, caminho e utm_*; sem outros parâmetros nem fragmento.
 * `extra`: outros parâmetros liberados (o Pixel da plataforma precisa do `fbclid` do anúncio).
 */
export function trackerSafeUrl(href: string, extra: readonly string[] = []): string {
  const url = new URL(href);
  const keep = new URLSearchParams();
  for (const [key, value] of url.searchParams) if (CAMPAIGN_PARAM.test(key) || extra.includes(key)) keep.append(key, value);
  const query = keep.toString();
  return `${url.origin}${url.pathname}${query ? `?${query}` : ""}`;
}

/**
 * Troca a URL da página pela versão segura antes de carregar os medidores (o histórico
 * nativo é integrado ao roteador do Next). Nenhuma das páginas medidas lê a query no
 * navegador; a da volta do pagamento só a usa na renderização do servidor.
 */
export function scrubLocationForTrackers(loc: Pick<Location, "href"> = location, hist: Pick<History, "replaceState"> = history, extra: readonly string[] = []) {
  const safe = trackerSafeUrl(loc.href, extra);
  if (safe !== loc.href) hist.replaceState(null, "", safe);
}

function inject(src: string) {
  if (document.querySelector(`script[src="${src}"]`)) return;
  const s = document.createElement("script");
  s.async = true;
  s.src = src;
  document.head.appendChild(s);
}

const metaInit = new Set<string>();
const googleInit = new Set<string>();

/** Carrega os scripts (uma vez por página) e registra cada ID uma vez. */
export function loadTrackers(ids: AdTrackingIds) {
  if (ids.metaPixelId) {
    if (!window.fbq) {
      // Mesmo efeito do snippet oficial do Meta, sem script inline (CSP).
      const q: unknown[][] = [];
      const fbq = ((...args: unknown[]) => {
        if (typeof fbq.callMethod === "function") (fbq.callMethod as (...a: unknown[]) => void)(...args);
        else q.push(args);
      }) as Fn;
      // disablePushState: o fbevents.js não dispara PageView sozinho nas navegações seguintes
      // (o comprador iria para "Minha conta" e a URL iria junto).
      Object.assign(fbq, { push: fbq, loaded: true, version: "2.0", queue: q, disablePushState: true });
      window.fbq = window._fbq = fbq;
      inject("https://connect.facebook.net/en_US/fbevents.js");
    }
    if (!metaInit.has(ids.metaPixelId)) {
      metaInit.add(ids.metaPixelId);
      // Antes do init: sem eventos automáticos (cliques, textos de botões, metadados da página).
      window.fbq("set", "autoConfig", false, ids.metaPixelId);
      window.fbq("init", ids.metaPixelId);
    }
  }
  const google = [ids.ga4MeasurementId, ids.googleAdsTag?.split("/")[0]].filter((v): v is string => !!v);
  if (google.length) {
    if (!window.gtag) {
      window.dataLayer = window.dataLayer ?? [];
      // gtag espera o objeto `arguments`, não um array.
      window.gtag = function gtag() {
        // eslint-disable-next-line prefer-rest-params
        window.dataLayer!.push(arguments);
      };
      window.gtag("js", new Date());
      inject(`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(google[0])}`);
    }
    for (const id of google)
      if (!googleInit.has(id)) {
        googleInit.add(id);
        window.gtag("config", id);
      }
  }
}

/** Dispara o evento da etapa. A compra conta uma vez por pedido neste navegador. */
export function fireStage(ids: AdTrackingIds, stage: AdStage, storage: Pick<Storage, "getItem" | "setItem"> | null = safeStorage()) {
  const value = stage.valueCents == null ? undefined : stage.valueCents / 100;
  const base = { currency: "BRL", value };
  const items = [{ item_id: stage.eventId }];
  if (stage.kind === "purchase") {
    const key = `eb_px_compra_${stage.orderId}`;
    if (storage?.getItem(key)) return false;
    storage?.setItem(key, "1");
  }
  // trackSingle: o evento vai só para o pixel deste organizador, nunca para outro pixel já
  // carregado na mesma aba (de outro organizador ou o da TICKET24).
  const pixel = ids.metaPixelId;
  const fbq = pixel && window.fbq ? (...args: unknown[]) => window.fbq!("trackSingle", pixel, ...args) : undefined;
  const gtag = ids.ga4MeasurementId || ids.googleAdsTag ? window.gtag : undefined;
  if (stage.kind === "view") {
    fbq?.("PageView");
    fbq?.("ViewContent", { ...base, content_ids: [stage.eventId], content_type: "product" });
    gtag?.("event", "view_item", { ...base, items });
  } else if (stage.kind === "checkout") {
    fbq?.("PageView");
    fbq?.("InitiateCheckout", { ...base, content_ids: [stage.eventId], content_type: "product" });
    gtag?.("event", "begin_checkout", { ...base, items });
  } else {
    fbq?.("PageView");
    // eventID: o Meta descarta repetições do mesmo pedido.
    fbq?.("Purchase", { ...base, content_ids: [stage.eventId], content_type: "product" }, { eventID: stage.orderId });
    gtag?.("event", "purchase", { ...base, transaction_id: stage.publicCode, items });
    if (ids.googleAdsTag?.includes("/")) gtag?.("event", "conversion", { ...base, send_to: ids.googleAdsTag, transaction_id: stage.publicCode });
  }
  return true;
}

function safeStorage() {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** Aviso de consentimento + medição da etapa. Só é renderizado em evento com algum ID configurado. */
export function AdTracking({ ids, stage, organizationId }: { ids: AdTrackingIds; stage: AdStage; organizationId: string }) {
  const consent = useConsent(organizationId);
  useEffect(() => {
    if (consent !== "aceito" || !hasAdTracking(ids)) return;
    scrubLocationForTrackers();
    loadTrackers(ids);
    fireStage(ids, stage);
    // O estágio é fixo por página; o id do evento/pedido identifica a medição.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [consent, ids.metaPixelId, ids.ga4MeasurementId, ids.googleAdsTag, stage.kind, stage.eventId]);
  if (consent !== null || !hasAdTracking(ids)) return null;
  return (
    <ConsentBanner onChoose={(c) => writeConsent(organizationId, c)}>
      O organizador deste evento usa ferramentas de medição de anúncios (Meta e Google), que gravam cookies no seu navegador. Elas não recebem seu nome,
      e-mail ou CPF. A escolha vale só para os eventos deste organizador.
    </ConsentBanner>
  );
}

function ConsentBanner({ children, onChoose }: { children: ReactNode; onChoose: (c: ConsentChoice) => void }) {
  return (
    <div role="region" aria-label="Aviso de cookies" className="fixed inset-x-0 bottom-0 z-50 p-2 sm:p-4" data-testid="consent-banner">
      <div className="mx-auto flex max-w-3xl flex-col gap-2 rounded-2xl border border-border bg-card p-3 shadow-lg sm:gap-3 sm:p-4 sm:flex-row sm:items-center">
        <p className="text-xs sm:text-sm">
          {children}{" "}
          <Link href="/privacidade" className="font-semibold text-secondary underline">
            Saiba mais
          </Link>
        </p>
        <div className="flex shrink-0 gap-2 max-sm:[&>button]:flex-1">
          <Button type="button" variant="outline" size="sm" onClick={() => onChoose("recusado")}>
            Recusar
          </Button>
          <Button type="button" size="sm" onClick={() => onChoose("aceito")}>
            Aceitar
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Pixel da TICKET24 carregado nesta aba (com o aceite), para os eventos da própria página. */
let platformPixel: string | null = null;

/**
 * Evento do Meta Pixel da TICKET24 (ex.: "Lead" no botão do WhatsApp). Sem o pixel
 * carregado com o aceite, não faz nada. Vai só para o pixel da plataforma (trackSingle).
 */
export function trackPlatformEvent(name: "Lead" | "ViewContent") {
  if (platformPixel && window.fbq) window.fbq("trackSingle", platformPixel, name);
}

/**
 * Meta Pixel da própria TICKET24 nas páginas de divulgação (home e Publique seu evento), para
 * medir as campanhas dela. Mesmo cuidado dos pixels de organizador: só carrega com o aceite,
 * sem configuração automática, e a URL fica só com utm_* e o `fbclid` do anúncio (que o Meta
 * usa para ligar a visita ao clique; o cadastro é contado depois pelo servidor).
 */
export function PlatformAdTracking({ pixelId }: { pixelId: string }) {
  const consent = useConsent(PLATFORM_CONSENT_ID);
  useEffect(() => {
    if (consent !== "aceito") return;
    scrubLocationForTrackers(location, history, ["fbclid"]);
    loadTrackers({ metaPixelId: pixelId, ga4MeasurementId: null, googleAdsTag: null });
    platformPixel = pixelId;
    window.fbq?.("trackSingle", pixelId, "PageView");
  }, [consent, pixelId]);
  if (consent !== null) return null;
  return (
    <ConsentBanner onChoose={(c) => writeConsent(PLATFORM_CONSENT_ID, c)}>
      A TICKET24 usa o Meta Pixel (cookies do Facebook e Instagram) para medir os próprios anúncios. Ele não recebe seu nome, e-mail ou CPF.
    </ConsentBanner>
  );
}

/** Rodapé: apaga a escolha e recarrega, para o aviso aparecer de novo. */
export function ConsentPreferencesButton({ className }: { className?: string }) {
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        document.cookie = `${CONSENT_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
        location.reload();
      }}
    >
      Preferências de cookies
    </button>
  );
}
