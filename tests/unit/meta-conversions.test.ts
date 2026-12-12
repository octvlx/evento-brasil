import { describe, expect, it, vi } from "vitest";
import { buildMetaEventPayload, META_GRAPH_VERSION, platformPixelAccepted, sendMetaServerEvent, type MetaServerEvent } from "@/server/services/meta-conversions";

const event: MetaServerEvent = {
  eventName: "CompleteRegistration",
  eventId: "org-abc",
  eventSourceUrl: "https://ticket24.com.br/organizador/cadastro",
  ip: "200.10.20.30",
  userAgent: "Mozilla/5.0",
  fbp: "fb.1.1765400000000.1234567890",
  fbc: "fb.1.1765400000000.IwAR_abc-123",
};

describe("Conversions API do Pixel da TICKET24", () => {
  it("só com o aceite do Pixel da TICKET24 (o aceite de um organizador não vale)", () => {
    expect(platformPixelAccepted("a=1; eb_consent=orgA:a.ticket24:a")).toBe(true);
    expect(platformPixelAccepted("eb_consent=ticket24:r")).toBe(false);
    expect(platformPixelAccepted("eb_consent=orgA:a")).toBe(false);
    expect(platformPixelAccepted("")).toBe(false);
  });

  it("corpo do evento: cookies do Pixel, IP e navegador, sem dado pessoal", () => {
    const body = buildMetaEventPayload(event, new Date("2026-12-11T12:00:00Z"))!;
    expect(body).toEqual({
      data: [
        {
          event_name: "CompleteRegistration",
          event_time: Date.UTC(2026, 11, 11, 12) / 1000,
          event_id: "org-abc",
          action_source: "website",
          event_source_url: "https://ticket24.com.br/organizador/cadastro",
          user_data: { client_ip_address: "200.10.20.30", client_user_agent: "Mozilla/5.0", fbp: event.fbp, fbc: event.fbc },
        },
      ],
    });
    expect(JSON.stringify(body)).not.toMatch(/em"|ph"|@|cpf|cnpj/i);
  });

  it("cookie do Pixel fora do formato não vai; sem nada que ligue ao clique, nada é enviado", () => {
    const body = buildMetaEventPayload({ ...event, fbp: "fb.1.123.<script>", fbc: "qualquer coisa" })!;
    expect(body.data[0].user_data).toEqual({ client_ip_address: "200.10.20.30", client_user_agent: "Mozilla/5.0", fbp: undefined, fbc: undefined });
    // IP sem navegador não basta para o Meta.
    expect(buildMetaEventPayload({ ...event, userAgent: null, fbp: undefined, fbc: undefined })).toBeNull();
    expect(buildMetaEventPayload({ ...event, userAgent: null })!.data[0].user_data.client_ip_address).toBeUndefined();
  });

  it("envia para a versão atual da Graph API e não quebra quando o Meta falha", async () => {
    const ok = vi.fn(async () => new Response("{}", { status: 200 }));
    expect(await sendMetaServerEvent({ pixelId: "123456789012345", accessToken: "tok" }, event, ok)).toBe(true);
    const [url, init] = ok.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://graph.facebook.com/${META_GRAPH_VERSION}/123456789012345/events`);
    expect(JSON.parse(String(init.body))).toMatchObject({ access_token: "tok", data: [{ event_id: "org-abc" }] });

    // Sem código de teste, o campo não vai.
    expect(JSON.parse(String(init.body))).not.toHaveProperty("test_event_code");

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect(await sendMetaServerEvent({ pixelId: "1", accessToken: "segredo" }, event, async () => new Response("", { status: 400 }))).toBe(false);
      expect(
        await sendMetaServerEvent({ pixelId: "1", accessToken: "segredo" }, event, async () => {
          throw new TypeError("fetch failed");
        }),
      ).toBe(false);
      expect(JSON.stringify(warn.mock.calls)).not.toContain("segredo");
    } finally {
      warn.mockRestore();
    }
  });

  it("código de teste vai no corpo; recusa do Meta registra o motivo, nunca o token", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const ok = vi.fn(async () => new Response("{}", { status: 200 }));
      await sendMetaServerEvent({ pixelId: "123456789012345", accessToken: "tok", testEventCode: "TEST12345" }, event, ok);
      const [, init] = ok.mock.calls[0] as unknown as [string, RequestInit];
      expect(JSON.parse(String(init.body))).toMatchObject({ test_event_code: "TEST12345" });
      expect(info).toHaveBeenCalledWith(expect.stringContaining("código de teste"));

      const denied = async () => new Response(JSON.stringify({ error: { message: "Invalid OAuth access token - Cannot parse access token" } }), { status: 400 });
      expect(await sendMetaServerEvent({ pixelId: "1", accessToken: "segredo" }, event, denied)).toBe(false);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("Invalid OAuth access token"));
      expect(JSON.stringify(warn.mock.calls)).not.toContain("segredo");
    } finally {
      info.mockRestore();
      warn.mockRestore();
    }
  });
});
