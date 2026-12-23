import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { CANCEL_HELP_HREF, HELP_FOR_ORGANIZERS_HREF, PUBLISH_EVENT_INFO_HREF } from "@/lib/help-links";
import { BRAND } from "@/lib/brand";
import { Logo } from "./logo";
import { PublishEventLink } from "./publish-event-link";
import { ConsentPreferencesButton } from "@/features/tracking/ad-tracking";
import { getPaymentAdapter } from "@/server/payments";

// text-left: o botão de preferências de cookies segue o alinhamento dos links.
const LINK = "rounded text-left text-sm text-white/70 transition hover:text-lime focus-visible:outline-lime";

export function SiteFooter() {
  // O aviso de ambiente de teste só aparece com o pagamento simulado (desenvolvimento,
  // preview). Em produção, com o Mercado Pago, ele dizia ao comprador que tudo era fictício.
  const simulated = getPaymentAdapter().isSimulated;
  return (
    <footer className="relative mt-20 print:hidden bg-night pb-[calc(6.5rem+env(safe-area-inset-bottom))] text-white md:pb-0">
      {/* Fio de luz no topo, como o do header ao rolar. */}
      <div className="nav-hairline absolute inset-x-0 top-0 h-px" aria-hidden />
      <div className="bg-dots">
        <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6">
          {/* Faixa para organizadores: a chamada principal do rodapé. */}
          <div className="flex flex-col gap-4 rounded-3xl border border-white/10 bg-white/[0.04] p-6 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-display text-lg font-extrabold sm:text-xl">Vai produzir um evento?</p>
              <p className="mt-1 text-sm text-white/70">Publique na {BRAND.name}, venda com PIX e cartão e controle a entrada com QR Code.</p>
            </div>
            <PublishEventLink
              className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-full bg-lime px-5 text-sm font-bold text-night transition hover:shadow-glow-lime focus-visible:outline-lime"
            >
              Publique seu evento <ArrowRight className="size-4" aria-hidden />
            </PublishEventLink>
          </div>

          <div className="mt-10 grid grid-cols-2 gap-x-6 gap-y-10 lg:grid-cols-[1.4fr_repeat(4,1fr)]">
            <div className="col-span-2 space-y-3 lg:col-span-1">
              <Logo inverted />
              <p className="max-w-xs text-sm text-white/70">{BRAND.tagline}.</p>
            </div>
            <FooterCol
              title="Descobrir"
              links={[
                ["/eventos", "Explorar eventos"],
                ["/cidades", "Cidades"],
                ["/meus-ingressos", "Meus ingressos"],
              ]}
            />
            <FooterCol
              title="Para organizadores"
              links={[
                [PUBLISH_EVENT_INFO_HREF, "Publique seu evento"],
                ["/organizador", "Painel do organizador"],
                [HELP_FOR_ORGANIZERS_HREF, "Ajuda para organizadores"],
              ]}
            />
            <FooterCol
              title="Ajuda"
              links={[
                ["/ajuda", "Central de ajuda"],
                ["/ajuda#contato", "Atendimento ao cliente"],
                [CANCEL_HELP_HREF, "Cancelar compra / arrependimento"],
              ]}
            />
            <FooterCol
              title="Legal"
              links={[
                ["/termos", "Termos de uso"],
                ["/privacidade", "Privacidade (LGPD)"],
              ]}
              extra={<ConsentPreferencesButton className={LINK} />}
            />
          </div>
        </div>
      </div>
      <div className="border-t border-white/10">
        <p className="mx-auto max-w-7xl px-4 py-5 text-xs text-white/60 sm:px-6">
          © {BRAND.name}.{simulated && " Ambiente de desenvolvimento — eventos e pagamentos exibidos são fictícios."}
        </p>
      </div>
    </footer>
  );
}

function FooterCol({ title, links, extra }: { title: string; links: [string, string][]; extra?: React.ReactNode }) {
  return (
    <div>
      <h2 className="mb-3 text-xs font-bold uppercase tracking-widest text-lime">{title}</h2>
      <ul className="space-y-2.5">
        {links.map(([href, label]) => (
          <li key={href}>
            <Link href={href} className={LINK}>
              {label}
            </Link>
          </li>
        ))}
        {extra && <li>{extra}</li>}
      </ul>
    </div>
  );
}
