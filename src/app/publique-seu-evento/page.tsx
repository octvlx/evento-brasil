import type { Metadata } from "next";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { connection } from "next/server";
import Image from "next/image";
import { ArrowRight, CheckCircle2, ChevronDown, UserPlus } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/primitives";
import { BySession } from "@/components/site/by-session";
import { commissionHeadline, PROMOTION_NAME, promotionLastDay } from "@/features/fees/policy";
import { formatDateShort } from "@/lib/datetime";
import eventsShot from "./eventos.webp";
import doorShot from "./portaria.webp";
import panelShot from "./painel.webp";
import { PayoutSimulator } from "@/features/fees/payout-simulator";
import { WhatsAppFloatingButton } from "@/features/producer-leads/whatsapp-button";
import { WhatsAppContactButton } from "@/features/producer-leads/whatsapp-cta";
import { OrganizerOriginCapture } from "@/features/producer-leads/origin-capture";
import { PlatformPixel } from "@/features/tracking/platform-pixel";
import { BRAND } from "@/lib/brand";
import { HELP_FOR_ORGANIZERS_HREF, MP_FEES_HELP_URL, SIGN_UP_TO_PUBLISH_HREF, START_PUBLISHING_HREF } from "@/lib/help-links";
import { formatBRL } from "@/lib/money";
import { db } from "@/server/db";
import { getPaymentAdapter } from "@/server/payments";
import { commissionReturnedOnRefund, currentPlatformCommissionRule } from "@/server/services/commission";
import { ARREPENDIMENTO_DAYS } from "@/server/services/refunds";

// Buscas de organizador: "vender ingressos online", "plataforma para vender ingressos",
// "venda de ingressos com PIX", "check-in com QR Code".
export const metadata: Metadata = {
  title: "Venda ingressos online com PIX e QR Code",
  description: `Plataforma para vender ingressos online: crie o evento, receba com PIX ou cartão pelo Mercado Pago e faça o check-in com QR Code. Veja as taxas na ${BRAND.name}.`,
  alternates: { canonical: "/publique-seu-evento" },
};

// Página explicativa para organizadores, aberta sem login. Só descreve o que existe no
// produto: as etapas seguem os serviços (organizers.ts, events.ts) e os valores de
// comissão vêm da regra de plataforma vigente no banco (o admin pode alterá-la).

/** Prazo de análise prometido ao organizador (cadastro e cada evento enviado). */
const REVIEW_SLA = "24 horas";

const STEPS = [
  { title: "Cadastre-se", text: `Com CPF ou CNPJ. A ${BRAND.name} analisa o cadastro em até ${REVIEW_SLA}.` },
  { title: "Crie o evento", text: `Data, local, ingressos e preços. O evento passa por análise, em até ${REVIEW_SLA}, e vai ao ar.` },
  { title: "Venda e receba", text: "O público paga com PIX ou cartão e o dinheiro vai para a conta do Mercado Pago da sua organização." },
] as const;

const SCREENS = [
  { image: panelShot, alt: "Painel do organizador no celular, com ingressos vendidos, check-ins e vendas", title: "Vendas no painel", text: "Acompanhe vendas, participantes e repasses." },
  { image: doorShot, alt: "Leitor da portaria no celular mostrando “Entrada liberada”", title: "Portaria no celular", text: "Lê o QR Code e avisa se o ingresso já foi usado, até sem internet." },
] as const;

export default function PublishEventPage() {
  return (
    <div className="pb-6">
      <PlatformPixel />
      <WhatsAppFloatingButton />
      {/* Abertura */}
      <section className="mx-auto max-w-7xl px-4 pt-6 sm:px-6 sm:pt-8">
        <div className="bg-hero relative overflow-hidden rounded-3xl px-6 py-10 text-white sm:px-12 sm:py-14">
          <div className="bg-dots pointer-events-none absolute inset-0" aria-hidden />
          <div className="relative max-w-2xl">
            <p className="mb-3 text-sm font-semibold text-lime">Para produtores, casas, artistas e coletivos</p>
            <h1 className="font-display text-3xl font-extrabold leading-tight sm:text-5xl">Venda ingressos online na {BRAND.name}</h1>
            <p className="mt-3 text-base text-white/85 sm:text-lg">Receba com PIX ou cartão e controle a entrada com QR Code, tudo pelo celular.</p>
            <Suspense fallback={null}>
              <PromotionBadge />
            </Suspense>
            <div className="mt-6 flex flex-col gap-3 sm:flex-row">
              <BySession
                signedIn={
                  <Link href={START_PUBLISHING_HREF} className={buttonVariants({ variant: "accent", size: "lg" })}>
                    Começar a publicar <ArrowRight aria-hidden />
                  </Link>
                }
                signedOut={
                  <Link href={SIGN_UP_TO_PUBLISH_HREF} className={buttonVariants({ variant: "accent", size: "lg" })}>
                    Criar conta grátis <ArrowRight aria-hidden />
                  </Link>
                }
              />
              <WhatsAppContactButton variant="outline" className={ON_DARK} />
            </div>
            <p className="mt-4 text-sm text-white/75">
              <BySession
                signedIn="Você já entrou na sua conta."
                signedOut={
                  <>
                    Já tem conta?{" "}
                    <Link href={START_PUBLISHING_HREF} className="font-semibold text-lime underline-offset-2 hover:underline">
                      Começar a publicar
                    </Link>
                  </>
                }
              />
            </p>
          </div>
          {/* Só no computador, onde sobra espaço à direita: no celular as telas vêm logo abaixo. */}
          <HeroPhone />
        </div>
      </section>

      {/* Telas do produto */}
      <section aria-labelledby="telas" className="mx-auto mt-10 max-w-4xl px-4 sm:px-6">
        <h2 id="telas" className="font-display text-2xl font-extrabold sm:text-3xl">
          Você controla tudo pelo celular
        </h2>
        <div className="mt-5 grid grid-cols-2 gap-3 sm:gap-6">
          {SCREENS.map(({ image, alt, title, text }) => (
            <figure key={title} className="overflow-hidden rounded-2xl border border-border bg-card shadow-card">
              <Image src={image} alt={alt} placeholder="blur" sizes="(min-width: 896px) 420px, 50vw" className="h-auto w-full border-b border-border" />
              <figcaption className="p-3 sm:p-5">
                <span className="block font-bold">{title}</span>
                <span className="mt-1 block text-sm text-muted-foreground">{text}</span>
              </figcaption>
            </figure>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">Telas do sistema com dados de exemplo.</p>
      </section>

      {/* Passo a passo */}
      <section aria-labelledby="como-funciona" className="mx-auto mt-10 max-w-4xl px-4 sm:px-6">
        <h2 id="como-funciona" className="font-display text-2xl font-extrabold sm:text-3xl">
          Como funciona
        </h2>
        <ol className="mt-5 grid gap-4 sm:grid-cols-3">
          {STEPS.map(({ title, text }, i) => (
            <li key={title} className="flex gap-3 sm:flex-col">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-night font-display font-extrabold text-lime" aria-hidden>
                {i + 1}
              </span>
              <div>
                <h3 className="font-bold">{title}</h3>
                <p className="text-sm text-muted-foreground">{text}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      {/* Comissões e taxas (valores da regra vigente) */}
      <section id="taxas" aria-labelledby="taxas-titulo" className="mx-auto mt-10 max-w-4xl scroll-mt-20 px-4 sm:px-6">
        <h2 id="taxas-titulo" className="font-display text-2xl font-extrabold sm:text-3xl">
          Comissões e taxas
        </h2>
        <Suspense fallback={<Skeleton className="mt-5 h-72" />}>
          <Fees />
        </Suspense>
      </section>

      {/* Perguntas frequentes */}
      <section aria-labelledby="perguntas" className="mx-auto mt-10 max-w-4xl px-4 sm:px-6">
        <h2 id="perguntas" className="font-display text-2xl font-extrabold sm:text-3xl">
          Perguntas frequentes
        </h2>
        <div className="mt-5 divide-y divide-border rounded-2xl border border-border bg-card shadow-card">
          {FAQ.map(([q, a]) => (
            <details key={q} className="group px-5 py-4">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 rounded-lg font-semibold [&::-webkit-details-marker]:hidden">
                {q}
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-muted text-lg leading-none transition-transform group-open:rotate-45 motion-reduce:transition-none" aria-hidden>
                  +
                </span>
              </summary>
              <p className="mt-2 text-sm text-muted-foreground">{a}</p>
            </details>
          ))}
        </div>
        <p className="mt-4 text-sm text-muted-foreground">
          Mais respostas na{" "}
          <Link href={HELP_FOR_ORGANIZERS_HREF} className="font-semibold text-secondary underline-offset-2 hover:underline">
            Central de ajuda para organizadores
          </Link>
          .
        </p>
      </section>

      {/* Chamada final: cadastro ou conversa. */}
      <section id="quero-vender" aria-labelledby="quero-vender-titulo" className="mx-auto mt-10 max-w-7xl scroll-mt-24 px-4 sm:px-6">
        <div className="relative overflow-hidden rounded-3xl bg-night px-6 py-10 text-center text-white sm:py-12">
          <div className="bg-dots pointer-events-none absolute inset-0" aria-hidden />
          <div className="relative">
            <h2 id="quero-vender-titulo" className="font-display text-2xl font-extrabold sm:text-3xl">
              Pronto para <span className="text-lime">publicar?</span>
            </h2>
            <p className="mx-auto mt-2 max-w-xl text-white/80">Comece agora ou fale com a gente: ajudamos você a começar ou a migrar.</p>
            <div className="mx-auto mt-6 flex max-w-xs flex-col gap-3">
              <BySession
                signedIn={
                  <Link href={START_PUBLISHING_HREF} className={buttonVariants({ variant: "accent", size: "lg" })}>
                    Começar a publicar <ArrowRight aria-hidden />
                  </Link>
                }
                signedOut={
                  <Link href={SIGN_UP_TO_PUBLISH_HREF} className={buttonVariants({ variant: "accent", size: "lg" })}>
                    <UserPlus aria-hidden /> Criar conta grátis
                  </Link>
                }
              />
              <WhatsAppContactButton variant="outline" className={ON_DARK} />
            </div>
          </div>
        </div>
        <OrganizerOriginCapture />
      </section>
    </div>
  );
}

/** Celular com o painel do organizador, saindo pela borda de baixo da abertura. */
function HeroPhone() {
  return (
    <div className="absolute right-28 top-12 hidden w-72 xl:block">
      <div className="overflow-hidden rounded-[2.5rem] border-8 border-black bg-card shadow-2xl ring-1 ring-white/20">
        <Image src={eventsShot} alt="Painel do organizador no celular, com os ingressos vendidos de cada evento" sizes="288px" className="h-auto w-full" />
      </div>
      <p className="absolute -left-20 top-56 flex items-center gap-2 rounded-2xl bg-success px-4 py-3 font-bold text-white shadow-xl" aria-hidden>
        <CheckCircle2 className="size-5" /> Entrada liberada
      </p>
    </div>
  );
}

/** Botão secundário sobre fundo escuro. */
const ON_DARK = "border-white/30 bg-white/10 text-white hover:bg-white/20";

function Check() {
  return <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-secondary" aria-hidden />;
}

const FAQ: [string, string][] = [
  [
    "E se o meu evento for gratuito?",
    "Crie o ingresso com preço R$ 0,00: não há comissão nem taxa e você não precisa de conta do Mercado Pago. O público reserva, recebe o ingresso com QR Code e você usa a mesma lista de participantes e a mesma portaria. Cortesias com cupom de 100% também não pagam comissão.",
  ],
  ["Preciso ter CNPJ?", "Não. Dá para se cadastrar como pessoa física (CPF) — artistas, coletivos e produtores independentes — ou como empresa (CNPJ)."],
  [
    "Quanto tempo leva a aprovação?",
    `Até ${REVIEW_SLA}, tanto para o cadastro da organização quanto para cada evento enviado. Enquanto isso, a situação aparece como “em análise” no painel do organizador; se algo for recusado, o motivo é informado e você pode corrigir e enviar de novo.`,
  ],
  [
    "Posso ter equipe, cupons e links de divulgação?",
    "Sim. Convide pessoas para administrar, gerenciar eventos, cuidar do financeiro ou fazer a portaria, crie cupons de desconto e use links rastreados para saber de onde vêm as vendas.",
  ],
  ["Posso criar mais de um tipo de ingresso?", "Sim: inteira, meia-entrada, setores e lotes, cada um com preço, quantidade e período de venda. A meia-entrada segue a cota legal, controlada automaticamente."],
  [
    "Como recebo o dinheiro das vendas?",
    "Os pagamentos vão direto para a conta do Mercado Pago conectada pela organização; a taxa de serviço paga pelo comprador fica com a plataforma. O Mercado Pago desconta a tarifa dele e libera o saldo nos prazos da tabela dele, que variam entre PIX e cartão. No painel, em Vendas e repasses, você vê quando cada venda fica disponível.",
  ],
  [
    "E se eu precisar cancelar o evento?",
    "O cancelamento é feito pelo painel. Quem comprou recebe o reembolso integral automaticamente, incluindo a taxa de serviço, quando houver. Como o dinheiro das vendas está na sua conta do Mercado Pago, os estornos saem do saldo dela (a parte da taxa de serviço é devolvida pela plataforma). Mantenha saldo suficiente: sem saldo, o Mercado Pago recusa o estorno até a conta ter dinheiro de novo.",
  ],
  [
    "Posso alterar o evento depois de publicado?",
    "Sim. Mudanças importantes, como data, horário ou local, são avisadas a quem comprou, que passa a ter um prazo para pedir reembolso integral.",
  ],
  [
    "Como funciona a entrada no dia?",
    "A equipe de portaria usa o check-in pelo celular: lê o QR code de cada ingresso e o sistema avisa se ele já foi usado, transferido ou cancelado. Se a internet do local for ruim, baixe a lista de ingressos antes: a leitura continua sem conexão e sincroniza quando a internet volta. Para abrir mais rápido, adicione o atalho “Portaria” à tela inicial do celular a partir da página de check-in.",
  ],
];

/** Selo da abertura: só aparece com uma promoção (regra de plataforma com data de fim). */
async function PromotionBadge() {
  await connection();
  const rule = await currentPlatformCommissionRule(db);
  if (!rule?.activeTo) return null;
  const offer =
    rule.percentBps === 0
      ? rule.fixedCentsPerTicket > 0
        ? `0% de comissão: só ${formatBRL(rule.fixedCentsPerTicket)} por ingresso, pagos pelo comprador`
        : "0% de comissão"
      : commissionHeadline(rule);
  return (
    <p className="mt-5 rounded-2xl bg-lime px-4 py-3 font-bold leading-snug text-night sm:w-fit" data-testid="promotion-badge">
      <span className="block text-xs uppercase tracking-wide">{PROMOTION_NAME}</span>
      <span className="block">
        {offer}. Até {formatDateShort(promotionLastDay(rule.activeTo))}.
      </span>
    </p>
  );
}

/** Valores da regra de comissão de plataforma vigente; exemplos calculados com a mesma função do checkout. */
async function Fees() {
  await connection();
  const rule = await currentPlatformCommissionRule(db);
  if (!rule) {
    return (
      <p className="mt-6 rounded-2xl border border-warning/40 bg-warning-soft p-5 text-sm text-warning">
        Os valores de comissão ainda não foram configurados. Fale com o atendimento antes de publicar um evento pago.
      </p>
    );
  }
  const percent = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 }).format(rule.percentBps / 100);
  const fixed = rule.fixedCentsPerTicket;
  const buyerPays = rule.bearer === "BUYER";
  const what = commissionHeadline(rule);
  // Valor fixo não reembolsável (regra do admin): só na desistência do comprador depois do
  // prazo de arrependimento; o mesmo critério de retainedFixedFeeCents (refunds.ts).
  const fixedRetained = fixed > 0 && !rule.fixedFeeRefundable;
  const fixedRetainedNote = fixedRetained
    ? `O valor fixo de ${formatBRL(fixed)} por ingresso não é devolvido quando o comprador desiste depois de ${ARREPENDIMENTO_DAYS} dias da compra; no arrependimento (até ${ARREPENDIMENTO_DAYS} dias) e em alteração ou cancelamento do evento, tudo é devolvido.`
    : undefined;
  const refundReturned = commissionReturnedOnRefund(rule, getPaymentAdapter().isSimulated);
  // Promoção: a versão agendada para o fim dela é a que volta a valer.
  const after = rule.activeTo ? await db.commissionRule.findFirst({ where: { scope: "PLATFORM", activeFrom: rule.activeTo } }) : null;
  return (
    <div className="mt-5 space-y-3">
      <div className="rounded-2xl border border-border bg-card p-5 shadow-card sm:p-6">
        <p className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          {rule.activeTo ? `${PROMOTION_NAME} · até ${formatDateShort(promotionLastDay(rule.activeTo))}` : "Comissão padrão da plataforma"}
        </p>
        <p className="mt-1 font-display text-4xl font-extrabold">{what}</p>
        {rule.activeTo && (
          <p className="mt-2 text-sm text-muted-foreground" data-testid="promotion-terms">
            {rule.percentBps === 0 ? "Sem comissão descontada do seu repasse. " : ""}
            Vale para os ingressos vendidos até {formatDateShort(promotionLastDay(rule.activeTo))}, inclusive; cada pedido mantém as taxas da data da compra.
            {after ? ` Depois, a comissão padrão volta a ser de ${commissionHeadline(after)}.` : ""}
          </p>
        )}
        <ul className="mt-4 space-y-2 text-sm text-foreground/90">
          <li className="flex gap-2">
            <Check />
            {buyerPays
              ? "Quem paga é o comprador, como taxa de serviço, mostrada antes do pagamento. Você recebe o valor do ingresso."
              : fixed > 0
                ? `Você paga ${percent}% do ingresso; os ${formatBRL(fixed)} são pagos pelo comprador, como taxa de serviço.`
                : "Quem paga é a organização: a comissão é descontada do valor que você recebe."}
          </li>
          <li className="flex gap-2">
            <Check />
            {rule.processingFeeBearer === "PLATFORM" ? (
              "A tarifa do Mercado Pago pelo processamento do pagamento é absorvida pela plataforma."
            ) : (
              <span>
                O Mercado Pago desconta a tarifa dele do valor recebido:{" "}
                <a href={MP_FEES_HELP_URL} target="_blank" rel="noopener noreferrer" className="font-semibold text-secondary underline-offset-2 hover:underline">
                  veja a tabela do Mercado Pago
                </a>
                .
              </span>
            )}
          </li>
          <li className="flex gap-2">
            <Check />
            Ingresso gratuito não paga comissão nem taxa.
          </li>
        </ul>
      </div>
      <More title="Simule quanto você recebe">
        <PayoutSimulator
          rule={{ percentBps: rule.percentBps, fixedCentsPerTicket: rule.fixedCentsPerTicket, bearer: rule.bearer }}
          processingByOrganizer={rule.processingFeeBearer !== "PLATFORM"}
          fixedFeeRetainedNote={fixedRetainedNote}
        />
      </More>
      <More title="Todas as regras das taxas">
        {fixed > 0 && (
          <dl className="mt-3 grid grid-cols-2 gap-2 text-sm" data-testid="commission-parts">
            <div className="rounded-xl bg-muted px-3 py-2">
              <dt className="text-xs text-muted-foreground">Percentual</dt>
              <dd className="font-bold tabular-nums">{percent}% do valor do ingresso</dd>
            </div>
            <div className="rounded-xl bg-muted px-3 py-2">
              <dt className="text-xs text-muted-foreground">Valor fixo</dt>
              <dd className="font-bold tabular-nums">
                {formatBRL(fixed)} por ingresso{fixedRetained ? " · não reembolsável" : ""}
              </dd>
            </div>
          </dl>
        )}
        <ul className="mt-4 space-y-2 text-sm text-foreground/90">
          <li className="flex gap-2">
            <Check />
            Incide sobre o valor de cada ingresso pago, já com o desconto de cupom, se houver.
          </li>
          <li className="flex gap-2">
            <Check />
            {buyerPays
              ? "Quem paga é o comprador, como taxa de serviço. Ela aparece separada no preço do ingresso, no card do evento e no checkout, antes do pagamento."
              : fixed > 0
                ? `O percentual de ${percent}% é pago pela organização, descontado do valor que você recebe. O valor fixo de ${formatBRL(fixed)} por ingresso é sempre pago pelo comprador, como taxa de serviço, que aparece separada no preço do ingresso, no card do evento e no checkout, antes do pagamento.`
                : "Quem paga é a organização: o comprador paga o valor do ingresso e a comissão é descontada do valor que você recebe."}
          </li>
          <li className="flex gap-2">
            <Check />
            {fixed > 0 ? `Na meia-entrada, o percentual incide sobre o valor da meia e o valor fixo é cobrado inteiro (${formatBRL(fixed)}).` : "Na meia-entrada, a comissão é proporcional ao valor da meia."}
          </li>
          <li className="flex gap-2">
            <Check />
            {rule.processingFeeBearer === "PLATFORM"
              ? "A tarifa do Mercado Pago pelo processamento do pagamento é absorvida pela plataforma."
              : "Além da comissão, o Mercado Pago cobra a própria tarifa pelo processamento do pagamento, conforme a tabela dele, descontada do valor recebido."}
          </li>
          <li className="flex gap-2">
            <Check />
            {refundReturned
              ? fixedRetained
                ? `Em reembolso, a comissão daquele ingresso também é devolvida, exceto o valor fixo de ${formatBRL(fixed)} quando o comprador desiste depois de ${ARREPENDIMENTO_DAYS} dias da compra. No arrependimento (até ${ARREPENDIMENTO_DAYS} dias) e em alteração ou cancelamento do evento, tudo é devolvido.`
                : "Em reembolso, a comissão daquele ingresso também é devolvida."
              : "Em reembolso, a comissão daquele ingresso não é devolvida."}
          </li>
        </ul>
        <p className="mt-4 text-xs text-muted-foreground">
          Este é o valor padrão. Condições diferentes podem ser combinadas com a {BRAND.name} para uma organização ou um evento; nesse caso, o valor aparece na criação do evento.
        </p>
      </More>
    </div>
  );
}

/** Detalhe recolhido: a página fica curta e a regra completa continua a um toque. */
function More({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="group rounded-2xl border border-border bg-card shadow-card">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 rounded-2xl px-5 py-4 font-semibold sm:px-6 [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown className="size-5 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
      </summary>
      <div className="px-5 pb-5 sm:px-6 sm:pb-6">{children}</div>
    </details>
  );
}
