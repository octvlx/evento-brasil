import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hasAdTracking } from "@/lib/ad-tracking";
import { adTrackingSchema } from "@/lib/ad-tracking-schema";
import { consentCookieValue, fireStage, loadTrackers, MAX_CONSENT_ENTRIES, parseConsent, readConsent, scrubLocationForTrackers, trackerSafeUrl } from "@/features/tracking/ad-tracking";

describe("formato dos IDs de medição", () => {
  it("aceita os formatos oficiais, tira espaços e transforma vazio em null", () => {
    expect(adTrackingSchema.parse({ metaPixelId: " 1234567890 12345 ", ga4MeasurementId: "G-ABC123XYZ", googleAdsTag: "AW-123456789/AbC-d_EfG" })).toEqual({
      metaPixelId: "123456789012345",
      ga4MeasurementId: "G-ABC123XYZ",
      googleAdsTag: "AW-123456789/AbC-d_EfG",
    });
    expect(adTrackingSchema.parse({ metaPixelId: "", ga4MeasurementId: " ", googleAdsTag: "AW-123456789" })).toEqual({ metaPixelId: null, ga4MeasurementId: null, googleAdsTag: "AW-123456789" });
  });

  it("recusa script, URL e formatos errados", () => {
    for (const bad of [
      { metaPixelId: "<script>", ga4MeasurementId: "", googleAdsTag: "" },
      { metaPixelId: "", ga4MeasurementId: "UA-12345-1", googleAdsTag: "" },
      { metaPixelId: "", ga4MeasurementId: "g-abc123xyz", googleAdsTag: "" },
      { metaPixelId: "", ga4MeasurementId: "", googleAdsTag: "https://evil.test/x" },
      { metaPixelId: "", ga4MeasurementId: "", googleAdsTag: "AW-123456789/\"onload=" },
    ])
      expect(adTrackingSchema.safeParse(bad).success).toBe(false);
  });

  it("hasAdTracking e leitura do cookie de consentimento", () => {
    expect(hasAdTracking({ metaPixelId: null, ga4MeasurementId: null, googleAdsTag: null })).toBe(false);
    expect(hasAdTracking({ metaPixelId: "1234567890", ga4MeasurementId: null, googleAdsTag: null })).toBe(true);
    expect(readConsent("orgA", "a=1; eb_consent=orgA:a.orgB:r; b=2")).toBe("aceito");
    expect(readConsent("orgB", "eb_consent=orgA:a.orgB:r")).toBe("recusado");
    expect(readConsent("orgC", "eb_consent=orgA:a.orgB:r")).toBeNull();
    expect(readConsent("orgA", "eb_consent=orgA:talvez")).toBeNull();
    expect(readConsent("orgA", "")).toBeNull();
  });

  it("consentimento por organizador: aceitar num não vale para outro; o formato antigo (global) pede de novo", () => {
    // Formato antigo, de antes da escolha por organizador: ninguém fica liberado.
    expect(readConsent("orgA", "eb_consent=aceito")).toBeNull();
    const accepted = consentCookieValue("eb_consent=aceito", "orgA", "aceito");
    expect(accepted).toBe("orgA:a");
    const both = consentCookieValue(`eb_consent=${accepted}`, "orgB", "recusado");
    expect(readConsent("orgA", `eb_consent=${both}`)).toBe("aceito");
    expect(readConsent("orgB", `eb_consent=${both}`)).toBe("recusado");
    // Mudar de ideia troca só a escolha daquele organizador.
    const changed = consentCookieValue(`eb_consent=${both}`, "orgA", "recusado");
    expect([...parseConsent(`eb_consent=${changed}`)]).toEqual([["orgB", "recusado"], ["orgA", "recusado"]]);
    // Id fora do formato não entra no cookie (nada de ";" ou "=" injetado).
    expect(consentCookieValue("", "x;y=z", "aceito")).toBe("");
  });

  it("o cookie guarda só as escolhas mais recentes", () => {
    let value = "";
    for (let i = 0; i < MAX_CONSENT_ENTRIES + 5; i++) value = consentCookieValue(`eb_consent=${value}`, `org${i}`, "aceito");
    const choices = parseConsent(`eb_consent=${value}`);
    expect(choices.size).toBe(MAX_CONSENT_ENTRIES);
    expect(choices.has("org0")).toBe(false);
    expect(choices.get(`org${MAX_CONSENT_ENTRIES + 4}`)).toBe("aceito");
  });
});

describe("eventos disparados", () => {
  const ids = { metaPixelId: "123456789012345", ga4MeasurementId: "G-ABC123XYZ", googleAdsTag: "AW-123456789/Rotulo1" };
  const fbq = vi.fn();
  const gtag = vi.fn();
  beforeEach(() => {
    vi.stubGlobal("window", { fbq, gtag });
    fbq.mockReset();
    gtag.mockReset();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("visita e início da compra com valor em reais e o id do evento", () => {
    fireStage(ids, { kind: "view", eventId: "ev1", valueCents: 4000 }, null);
    expect(fbq).toHaveBeenCalledWith("trackSingle", "123456789012345", "ViewContent", { currency: "BRL", value: 40, content_ids: ["ev1"], content_type: "product" });
    expect(gtag).toHaveBeenCalledWith("event", "view_item", { currency: "BRL", value: 40, items: [{ item_id: "ev1" }] });
    fireStage(ids, { kind: "checkout", eventId: "ev1", valueCents: 8560 }, null);
    expect(fbq).toHaveBeenCalledWith("trackSingle", "123456789012345", "InitiateCheckout", expect.objectContaining({ value: 85.6 }));
    expect(gtag).toHaveBeenCalledWith("event", "begin_checkout", expect.objectContaining({ value: 85.6 }));
  });

  it("compra: Meta com eventID do pedido, GA4 e conversão do Ads; uma vez por pedido; sem dado pessoal", () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const stage = { kind: "purchase" as const, eventId: "ev1", orderId: "ord1", publicCode: "EB-ABC123", valueCents: 12000 };
    expect(fireStage(ids, stage, storage)).toBe(true);
    expect(fbq).toHaveBeenCalledWith("trackSingle", "123456789012345", "Purchase", { currency: "BRL", value: 120, content_ids: ["ev1"], content_type: "product" }, { eventID: "ord1" });
    expect(gtag).toHaveBeenCalledWith("event", "purchase", { currency: "BRL", value: 120, transaction_id: "EB-ABC123", items: [{ item_id: "ev1" }] });
    expect(gtag).toHaveBeenCalledWith("event", "conversion", { currency: "BRL", value: 120, send_to: "AW-123456789/Rotulo1", transaction_id: "EB-ABC123" });
    const calls = fbq.mock.calls.length + gtag.mock.calls.length;
    expect(fireStage(ids, stage, storage)).toBe(false);
    expect(fbq.mock.calls.length + gtag.mock.calls.length).toBe(calls);
    expect(JSON.stringify([...fbq.mock.calls, ...gtag.mock.calls])).not.toMatch(/@|cpf|email/i);
  });

  it("só dispara nas ferramentas configuradas; Ads sem rótulo não registra conversão", () => {
    fireStage({ metaPixelId: null, ga4MeasurementId: null, googleAdsTag: "AW-123456789" }, { kind: "purchase", eventId: "e", orderId: "o", publicCode: "P", valueCents: 100 }, null);
    expect(fbq).not.toHaveBeenCalled();
    expect(gtag.mock.calls.map((c) => c[1])).toEqual(["purchase"]);
  });

  it("Meta: cada evento vai só para o pixel do organizador (nunca para outro pixel carregado na aba)", () => {
    fireStage(ids, { kind: "view", eventId: "ev1", valueCents: null }, null);
    expect(fbq.mock.calls.length).toBeGreaterThan(0);
    for (const call of fbq.mock.calls) expect(call.slice(0, 2)).toEqual(["trackSingle", "123456789012345"]);
  });
});

describe("o que os medidores veem da página", () => {
  it("URL só com caminho e utm_*: sem dados da volta do Mercado Pago nem fragmento", () => {
    const back =
      "https://ticket24.com.br/pedido/ord1?collection_id=123&collection_status=approved&payment_id=123&status=approved&external_reference=pay_abc&payment_type=account_money&merchant_order_id=9&preference_id=1-x&site_id=MLB&processing_mode=aggregator&merchant_account_id=null#ingressos";
    expect(trackerSafeUrl(back)).toBe("https://ticket24.com.br/pedido/ord1");
    expect(trackerSafeUrl("https://ticket24.com.br/eventos/show?utm_source=ig&ref=abc&utm_campaign=verao&utm_id=7")).toBe(
      "https://ticket24.com.br/eventos/show?utm_source=ig&utm_campaign=verao",
    );
    expect(trackerSafeUrl("https://ticket24.com.br/checkout/ord1")).toBe("https://ticket24.com.br/checkout/ord1");
    // Pixel da plataforma: o fbclid do anúncio fica; o resto continua saindo.
    expect(trackerSafeUrl("https://ticket24.com.br/publique-seu-evento?fbclid=AbC_1&ref=x&utm_source=instagram", ["fbclid"])).toBe(
      "https://ticket24.com.br/publique-seu-evento?fbclid=AbC_1&utm_source=instagram",
    );
    expect(trackerSafeUrl("https://ticket24.com.br/eventos/show?fbclid=AbC_1")).toBe("https://ticket24.com.br/eventos/show");
  });

  it("troca a URL no histórico só quando há algo a tirar", () => {
    const replaceState = vi.fn();
    scrubLocationForTrackers({ href: "https://ticket24.com.br/pedido/ord1?payment_id=1&external_reference=pay_abc" }, { replaceState });
    expect(replaceState).toHaveBeenCalledWith(null, "", "https://ticket24.com.br/pedido/ord1");
    replaceState.mockReset();
    scrubLocationForTrackers({ href: "https://ticket24.com.br/eventos/show?utm_source=ig" }, { replaceState });
    expect(replaceState).not.toHaveBeenCalled();
  });

  it("Meta: configuração automática desligada antes do init e sem PageView automático nas navegações", () => {
    const head = { appendChild: vi.fn() };
    vi.stubGlobal("window", {});
    vi.stubGlobal("document", { head, querySelector: () => null, createElement: () => ({}) });
    try {
      loadTrackers({ metaPixelId: "998877665544332", ga4MeasurementId: null, googleAdsTag: null });
      const fbq = (globalThis.window as Window).fbq!;
      expect(fbq.disablePushState).toBe(true);
      expect(fbq.queue).toEqual([
        ["set", "autoConfig", false, "998877665544332"],
        ["init", "998877665544332"],
      ]);
      expect(head.appendChild).toHaveBeenCalledWith(expect.objectContaining({ src: "https://connect.facebook.net/en_US/fbevents.js" }));
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
