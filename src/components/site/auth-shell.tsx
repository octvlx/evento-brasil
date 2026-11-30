import { QrCode, ShieldCheck, Zap } from "lucide-react";
import { LogoMark, Wordmark } from "./logo";

// O que a plataforma de fato faz (nada de números ou promessas que não existem).
const PERKS = [
  { icon: QrCode, title: "QR Code dinâmico", text: "O código muda o tempo todo: print ou PDF não passam na portaria." },
  { icon: Zap, title: "PIX na hora", text: "Pagou, o ingresso aparece na hora em Meus ingressos." },
  { icon: ShieldCheck, title: "Compra segura", text: "Pagamento processado pelo Mercado Pago." },
] as const;

/**
 * Telas de conta (entrar, criar conta, senha, verificação): painel escuro da marca com o que
 * a plataforma oferece e o formulário num card claro. No celular, uma faixa escura compacta
 * fica acima do card, no lugar do painel.
 */
export function AuthShell({ title, subtitle, children, footer }: { title: string; subtitle?: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div className="mx-auto grid max-w-5xl gap-6 px-4 py-8 sm:px-6 md:grid-cols-[1.05fr_1fr] md:gap-8 md:py-14">
      <aside className="bg-hero relative overflow-hidden rounded-3xl p-6 text-white shadow-lift md:flex md:flex-col md:justify-between md:p-10">
        <div className="bg-dots pointer-events-none absolute inset-0" aria-hidden />
        {/* Brilho de palco no canto (decorativo). */}
        <div className="pointer-events-none absolute -right-24 -top-24 size-72 rounded-full bg-lime/20 blur-3xl" aria-hidden />
        <div className="relative hidden items-center gap-2.5 font-display text-xl font-extrabold md:flex">
          <LogoMark className="size-10" />
          <Wordmark inverted />
        </div>
        <div className="relative">
          <p className="font-display text-xl font-extrabold leading-tight md:text-3xl">
            Seu próximo evento <span className="text-lime">começa aqui.</span>
          </p>
          <ul className="mt-6 hidden space-y-4 md:block">
            {PERKS.map(({ icon: Icon, title: perk, text }) => (
              <li key={perk} className="flex gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-white/10 ring-1 ring-white/15">
                  <Icon className="size-[18px] text-lime" aria-hidden />
                </span>
                <span>
                  <span className="block text-sm font-bold">{perk}</span>
                  <span className="block text-sm text-white/70">{text}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-white/75 md:hidden">QR Code dinâmico contra cambismo, PIX na hora e o que está rolando na sua cidade.</p>
        </div>
      </aside>
      <div className="flex flex-col justify-center rounded-3xl border border-border bg-card p-6 shadow-card sm:p-8">
        <h1 className="font-display text-2xl font-extrabold sm:text-3xl">{title}</h1>
        {subtitle && <p className="mt-1 text-muted-foreground">{subtitle}</p>}
        <div className="mt-6">{children}</div>
        {footer && <div className="mt-6 border-t border-border pt-5 text-sm text-muted-foreground">{footer}</div>}
      </div>
    </div>
  );
}
