import { describe, expect, it } from "vitest";
import { WHATSAPP_SALES_MESSAGE, whatsappChatUrl } from "@/features/producer-leads/whatsapp-button";

describe("botão do WhatsApp", () => {
  it("monta o link do wa.me só com dígitos e a mensagem codificada", () => {
    expect(whatsappChatUrl("+55 (11) 91234-5678", "Olá! Quero vender")).toBe("https://wa.me/5511912345678?text=Ol%C3%A1!%20Quero%20vender");
  });

  it("sem número completo (DDI + DDD), não há link", () => {
    expect(whatsappChatUrl("", WHATSAPP_SALES_MESSAGE)).toBeNull();
    expect(whatsappChatUrl("11 91234-5678", WHATSAPP_SALES_MESSAGE)).toBeNull();
  });
});
