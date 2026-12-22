"use client";

import { buttonVariants } from "@/components/ui/button";
import { trackPlatformEvent } from "@/features/tracking/ad-tracking";
import { WHATSAPP_SALES_NUMBER } from "@/lib/brand";
import { whatsappChatUrl, WhatsAppIcon, WHATSAPP_SALES_MESSAGE } from "./whatsapp-button";

/** Botão da seção "Quer vender ingressos aqui?": abre a conversa comercial no WhatsApp. */
export function WhatsAppContactButton() {
  const href = whatsappChatUrl(WHATSAPP_SALES_NUMBER, WHATSAPP_SALES_MESSAGE);
  if (!href) return null;
  return (
    // O clique conta como "Lead" no Pixel da TICKET24 (só se ele foi aceito e carregado).
    <a href={href} target="_blank" rel="noopener noreferrer" onClick={() => trackPlatformEvent("Lead")} className={buttonVariants({ variant: "accent", size: "lg", className: "w-full sm:w-auto [&_svg]:size-5" })}>
      <WhatsAppIcon /> Chamar no WhatsApp
    </a>
  );
}
