// Capa e mapa do evento (B5 da auditoria de 12/2026): só imagens do próprio site.
// Um link externo faria o navegador do visitante buscar a imagem no servidor de terceiros.
import { describe, expect, it } from "vitest";
import { isOwnImageUrl } from "@/server/storage";

const BUCKET = "https://img.ticket24.test";

describe("isOwnImageUrl", () => {
  it("aceita upload local, placeholder e o endereço público do bucket", () => {
    expect(isOwnImageUrl("/uploads/events/abc/capa.webp", undefined)).toBe(true);
    expect(isOwnImageUrl("/placeholder/show.svg", undefined)).toBe(true);
    expect(isOwnImageUrl(`${BUCKET}/events/abc/capa.webp`, BUCKET)).toBe(true);
    expect(isOwnImageUrl(`${BUCKET}/events/abc/capa.webp`, `${BUCKET}/`)).toBe(true);
  });

  it("recusa qualquer outro servidor", () => {
    expect(isOwnImageUrl("https://rastreio.example/pixel.jpg", BUCKET)).toBe(false);
    expect(isOwnImageUrl("http://rastreio.example/pixel.jpg", BUCKET)).toBe(false);
    expect(isOwnImageUrl("https://rastreio.example/pixel.jpg", undefined)).toBe(false);
    expect(isOwnImageUrl("//rastreio.example/pixel.jpg", BUCKET)).toBe(false);
    expect(isOwnImageUrl("javascript:alert(1)", BUCKET)).toBe(false);
    expect(isOwnImageUrl("data:image/png;base64,AAAA", BUCKET)).toBe(false);
  });

  it("recusa domínio parecido, caminho que sobe de pasta e barras invertidas", () => {
    expect(isOwnImageUrl(`${BUCKET}.rastreio.example/x.jpg`, BUCKET)).toBe(false);
    expect(isOwnImageUrl(`${BUCKET}@rastreio.example/x.jpg`, BUCKET)).toBe(false);
    expect(isOwnImageUrl(`${BUCKET}/`, BUCKET)).toBe(false);
    expect(isOwnImageUrl(`${BUCKET}/../x.jpg`, BUCKET)).toBe(false);
    expect(isOwnImageUrl("/\\rastreio.example/x.jpg", BUCKET)).toBe(false);
    expect(isOwnImageUrl("/uploads/x.jpg extra", BUCKET)).toBe(false);
  });

  it("bucket sem https não vale como origem própria", () => {
    expect(isOwnImageUrl("http://img.ticket24.test/x.jpg", "http://img.ticket24.test")).toBe(false);
  });
});
