import Link from "next/link";
import { CANCEL_HELP_HREF, PUBLISH_EVENT_INFO_HREF } from "@/lib/help-links";
import { BRAND } from "@/lib/brand";
import { Logo } from "./logo";
import { ConsentPreferencesButton } from "@/features/tracking/ad-tracking";
import { getPaymentAdapter } from "@/server/payments";

export function SiteFooter() {
  // O aviso de ambiente de teste só aparece com o pagamento simulado (desenvolvimento,
  // preview). Em produção, com o Mercado Pago, ele dizia ao comprador que tudo era fictício.
  const simulated = getPaymentAdapter().isSimulated;
  return (
    <footer className="mt-20 print:hidden bg-night pb-[calc(6.5rem+env(safe-area-inset-bottom))] text-white md:pb-0">
      <div className="mx-auto grid max-w-7xl gap-10 px-4 py-12 sm:px-6 md:grid-cols-4">
        <div className="space-y-3">
          <Logo inverted />
          <p className="max-w-xs text-sm text-white/70">{BRAND.tagline}.</p>
        </div>
        <FooterCol
          title="Para você"
          links={[
            ["/eventos", "Explorar eventos"],
            ["/cidades", "Cidades"],
            ["/meus-ingressos", "Meus ingressos"],
            [CANCEL_HELP_HREF, "Cancelar compra / arrependimento"],
            ["/ajuda", "Central de ajuda"],
          ]}
        />
        <FooterCol
          title="Para organizadores"
          links={[
            [PUBLISH_EVENT_INFO_HREF, "Publique seu evento"],
            ["/organizador", "Painel do organizador"],
            ["/ajuda#taxas", "Taxas e repasses"],
          ]}
        />
        <FooterCol
          title="Institucional"
          links={[
            ["/termos", "Termos de uso"],
            ["/privacidade", "Privacidade (LGPD)"],
            ["/ajuda#contato", "Atendimento ao cliente"],
          ]}
          extra={<ConsentPreferencesButton className="rounded text-sm text-white/75 hover:text-white focus-visible:outline-lime" />}
        />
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
      <ul className="space-y-2">
        {links.map(([href, label]) => (
          <li key={href}>
            <Link href={href} className="rounded text-sm text-white/75 hover:text-white focus-visible:outline-lime">
              {label}
            </Link>
          </li>
        ))}
        {extra && <li>{extra}</li>}
      </ul>
    </div>
  );
}
