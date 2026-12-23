"use client";

import { buttonVariants } from "@/components/ui/button";
import { trackPlatformEvent } from "@/features/tracking/ad-tracking";
import { WHATSAPP_SALES_NUMBER } from "@/lib/brand";
import { cn } from "@/lib/utils";
import { whatsappChatUrl, WhatsAppIcon, WHATSAPP_SALES_MESSAGE } from "./whatsapp-button";

/** Botão de /publique-seu-evento (abertura e chamada final): abre a conversa comercial no WhatsApp. */
export function WhatsAppContactButton({ variant = "accent", className }: { variant?: "accent" | "outline"; className?: string }) {
  const href = whatsappChatUrl(WHATSAPP_SALES_NUMBER, WHATSAPP_SALES_MESSAGE);
  if (!href) return null;
  return (
    // O clique conta como "Lead" no Pixel da TICKET24 (só se ele foi aceito e carregado).
    <a href={href} target="_blank" rel="noopener noreferrer" onClick={() => trackPlatformEvent("Lead")} className={buttonVariants({ variant, size: "lg", className: cn("[&_svg]:size-5", className) })}>
      <WhatsAppIcon /> Chamar no WhatsApp
    </a>
  );
}
