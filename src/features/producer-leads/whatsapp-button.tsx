import { BRAND, WHATSAPP_SALES_NUMBER } from "@/lib/brand";
import { cn } from "@/lib/utils";

/** Conversa no WhatsApp comercial, com a mensagem já escrita (null sem número). */
export function whatsappChatUrl(number: string, text: string): string | null {
  const digits = number.replace(/\D/g, "");
  if (digits.length < 12) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}

export const WHATSAPP_SALES_MESSAGE = `Olá! Vim pelo site da ${BRAND.name} e quero vender ingressos do meu evento.`;

export function WhatsAppIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn("fill-current", className)}>
      <path d="M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.62-.92-2.22-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.8.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.21 3.08c.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.69.63.71.23 1.36.2 1.87.12.57-.09 1.76-.72 2.01-1.41.25-.7.25-1.29.17-1.41-.07-.13-.27-.2-.57-.35ZM12.04 21.5h-.01a9.46 9.46 0 0 1-4.82-1.32l-.35-.21-3.58.94.96-3.49-.23-.36a9.43 9.43 0 0 1-1.45-5.03c0-5.22 4.25-9.47 9.48-9.47a9.4 9.4 0 0 1 6.7 2.78 9.4 9.4 0 0 1 2.77 6.7c0 5.22-4.25 9.46-9.47 9.46Zm8.06-17.53A11.33 11.33 0 0 0 12.04.63C5.76.63.65 5.74.65 12.02c0 2 .52 3.96 1.52 5.69L.55 23.6l6.04-1.58a11.36 11.36 0 0 0 5.44 1.39h.01c6.28 0 11.39-5.11 11.39-11.39 0-3.04-1.18-5.9-3.33-8.05Z" />
    </svg>
  );
}

/**
 * Botão flutuante do WhatsApp para produtores. No celular fica acima da barra de
 * navegação flutuante (que ocupa ~4 rem a partir de 0,75 rem do fundo); no computador,
 * no canto inferior direito. Fica sob o aviso de cookies (z-50) enquanto ele estiver aberto.
 */
export function WhatsAppFloatingButton({ number = WHATSAPP_SALES_NUMBER, message = WHATSAPP_SALES_MESSAGE }: { number?: string; message?: string }) {
  const href = whatsappChatUrl(number, message);
  if (!href) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Falar com a TICKET24 no WhatsApp"
      title="Falar no WhatsApp"
      data-testid="whatsapp-float"
      className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] right-4 z-40 inline-flex items-center gap-2 rounded-full bg-[#25d366] p-3.5 font-semibold text-white shadow-lg transition hover:bg-[#1ebe5a] hover:shadow-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#25d366] focus-visible:ring-offset-2 motion-safe:hover:scale-105 md:bottom-6 md:right-6 md:px-5 print:hidden"
    >
      <WhatsAppIcon className="size-7 shrink-0 md:size-6" />
      <span className="hidden md:inline">Fale com a gente</span>
    </a>
  );
}
