import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import {
  ArrowRight,
  BadgeCheck,
  BarChart3,
  CalendarPlus,
  CircleDollarSign,
  Gift,
  QrCode,
  Send,
  ShieldCheck,
  Ticket,
  UserPlus,
  Users,
} from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/primitives";
import { commissionHeadline, computeFees, PROMOTION_NAME, promotionLastDay } from "@/features/fees/policy";
import { formatDateShort } from "@/lib/datetime";
import { PayoutSimulator } from "@/features/fees/payout-simulator";
import { WhatsAppFloatingButton } from "@/features/producer-leads/whatsapp-button";
import { WhatsAppContactButton } from "@/features/producer-leads/whatsapp-cta";
import { OrganizerOriginCapture } from "@/features/producer-leads/origin-capture";
import { PlatformPixel } from "@/features/tracking/platform-pixel";
import { BRAND } from "@/lib/brand";
import { HELP_FOR_ORGANIZERS_HREF, SIGN_UP_TO_PUBLISH_HREF, START_PUBLISHING_HREF } from "@/lib/help-links";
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
  {
    icon: UserPlus,
    title: "Cadastre sua organização",
    text: "Crie sua conta grátis (ou entre) e informe os dados da organização e do responsável: pessoa física (CPF) ou empresa (CNPJ).",
  },
  {
    icon: BadgeCheck,
    title: "Aguarde a aprovação",
    text: `A equipe da ${BRAND.name} analisa o cadastro em até ${REVIEW_SLA} antes da primeira publicação. Você acompanha a situação no painel do organizador.`,
  },
  {
    icon: CalendarPlus,
    title: "Crie o evento",
    text: "Pelo assistente: data, local ou link online, descrição, tipos de ingresso, preços, quantidades e políticas de reembolso e transferência.",
  },
  {
    icon: Send,
    title: "Envie para publicação",
    text: `O evento passa por moderação, em até ${REVIEW_SLA}, antes de aparecer no site. Organizações liberadas pela plataforma para publicação automática vão direto ao ar.`,
  },
  {
    icon: BarChart3,
    title: "Venda e acompanhe",
    text: "No painel, você acompanha vendas, participantes e repasses, e faz o check-in pelo celular com o QR code de cada ingresso.",
  },
] as const;

const FEATURES = [
  { icon: Users, title: "Equipe com papéis", text: "Convide pessoas para administrar, gerenciar eventos, cuidar do financeiro ou fazer a portaria." },
  {
    icon: QrCode,
    title: "Check-in pelo celular, até sem internet",
    text: "Leitura do QR code na entrada, com aviso de ingresso já usado ou cancelado. Baixe a lista antes e a portaria continua funcionando se a internet cair. Instale o atalho “Portaria” na tela inicial do celular, sem loja de aplicativos.",
  },
  { icon: Ticket, title: "Cupons e links rastreados", text: "Crie cupons de desconto e links para saber de onde vêm as vendas." },
  { icon: ShieldCheck, title: "Regras claras para o público", text: "Política de reembolso e de transferência mostradas na página do evento, antes da compra." },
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
            <p className="mt-4 text-base text-white/85 sm:text-lg">
              Plataforma para vender ingressos de shows, festas, teatro e eventos: cadastre sua organização, crie o evento e venda com PIX ou cartão, ou distribua ingressos gratuitos com QR
              Code. Veja abaixo como funciona, quanto custa e o que muda para eventos gratuitos.
            </p>
            <Suspense fallback={null}>
              <PromotionBadge />
            </Suspense>
            <div className="mt-7 flex flex-wrap gap-3">
              <Link href={START_PUBLISHING_HREF} className={buttonVariants({ variant: "accent", size: "lg" })}>
                Começar a publicar <ArrowRight aria-hidden />
              </Link>
              <a href="#taxas" className={buttonVariants({ variant: "outline", size: "lg", className: "border-white/30 bg-white/10 text-white hover:bg-white/20" })}>
                Ver comissões e taxas
              </a>
            </div>
            <p className="mt-4 text-sm text-white/75">
              Prefere conversar antes?{" "}
              <a href="#quero-vender" className="font-semibold text-lime underline-offset-2 hover:underline">
                Fale com a gente
              </a>
              .
            </p>
          </div>
        </div>
      </section>

      {/* Passo a passo */}
      <section aria-labelledby="como-funciona" className="mx-auto mt-14 max-w-7xl px-4 sm:px-6">
        <h2 id="como-funciona" className="font-display text-2xl font-extrabold sm:text-3xl">
          Como funciona
        </h2>
        <p className="mt-1 text-muted-foreground">Do cadastro ao check-in, em cinco etapas.</p>
        <ol className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {STEPS.map(({ icon: Icon, title, text }, i) => (
            <li key={title} className="relative flex flex-col rounded-2xl border border-border bg-card p-5 shadow-card">
              <div className="mb-4 flex items-center justify-between">
                <span className="grid size-10 place-items-center rounded-xl bg-night text-lime">
                  <Icon className="size-5" aria-hidden />
                </span>
                <span className="font-display text-3xl font-extrabold text-border" aria-hidden>
                  {i + 1}
                </span>
              </div>
              <h3 className="font-bold">
                <span className="sr-only">Etapa {i + 1}: </span>
                {title}
              </h3>
              <p className="mt-1 text-sm text-muted-foreground">{text}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* Pagos e gratuitos */}
      <section aria-labelledby="tipos-de-evento" className="mx-auto mt-14 max-w-7xl px-4 sm:px-6">
        <h2 id="tipos-de-evento" className="font-display text-2xl font-extrabold sm:text-3xl">
          Eventos pagos e gratuitos
        </h2>
        <div className="mt-6 grid gap-4 md:grid-cols-2">
          <div className="rounded-2xl border border-border bg-card p-6 shadow-card">
            <span className="mb-4 grid size-11 place-items-center rounded-xl bg-secondary/10 text-secondary">
              <CircleDollarSign className="size-6" aria-hidden />
            </span>
            <h3 className="text-lg font-extrabold">Ingressos pagos</h3>
            <ul className="mt-3 space-y-2 text-sm text-foreground/90">
              <li className="flex gap-2"><Check />Para vender, conecte a conta do Mercado Pago da organização em Configurações. O valor das vendas vai para essa conta.</li>
              <li className="flex gap-2"><Check />O público paga com PIX ou cartão de crédito ou débito, pelo Mercado Pago.</li>
              <li className="flex gap-2"><Check />O ingresso só é emitido depois que o pagamento é confirmado.</li>
              <li className="flex gap-2"><Check />Há comissão da plataforma por ingresso vendido — veja os valores abaixo.</li>
              <li className="flex gap-2">
                <Check />
                <span>
                  O Mercado Pago cobra a própria tarifa e define quando o dinheiro fica disponível (PIX e cartão têm prazos diferentes):{" "}
                  <a href={MP_COSTS_URL} target="_blank" rel="noopener noreferrer" className="font-semibold text-secondary underline-offset-2 hover:underline">
                    veja a tabela do Mercado Pago
                  </a>
                  .
                </span>
              </li>
            </ul>
          </div>
          <div className="rounded-2xl border border-border bg-card p-6 shadow-card">
            <span className="mb-4 grid size-11 place-items-center rounded-xl bg-accent text-accent-foreground">
              <Gift className="size-6" aria-hidden />
            </span>
            <h3 className="text-lg font-extrabold">Ingressos gratuitos</h3>
            <ul className="mt-3 space-y-2 text-sm text-foreground/90">
              <li className="flex gap-2"><Check />Crie o tipo de ingresso com preço R$ 0,00 e defina a quantidade disponível.</li>
              <li className="flex gap-2"><Check />Ingresso gratuito não paga comissão e não passa por pagamento, então não exige conta do Mercado Pago.</li>
              <li className="flex gap-2"><Check />O público reserva com a conta {BRAND.name} e recebe o ingresso com QR code, como num evento pago.</li>
              <li className="flex gap-2"><Check />Você usa os mesmos recursos: lista de participantes, check-in e regras de transferência.</li>
            </ul>
            <p className="mt-4 text-xs text-muted-foreground">
              Também vale para cortesias com cupom de 100%: o ingresso sai por R$ 0,00 e não gera comissão. As etapas de cadastro, aprovação e moderação são as mesmas.
            </p>
          </div>
        </div>
      </section>

      {/* Comissões e taxas (valores da regra vigente) */}
      <section id="taxas" aria-labelledby="taxas-titulo" className="mx-auto mt-14 max-w-7xl scroll-mt-20 px-4 sm:px-6">
        <h2 id="taxas-titulo" className="font-display text-2xl font-extrabold sm:text-3xl">
          Comissões e taxas
        </h2>
        <Suspense fallback={<Skeleton className="mt-6 h-72" />}>
          <Fees />
        </Suspense>
      </section>

      {/* Recursos */}
      <section aria-labelledby="recursos" className="mx-auto mt-14 max-w-7xl px-4 sm:px-6">
        <h2 id="recursos" className="font-display text-2xl font-extrabold sm:text-3xl">
          O que você tem no painel
        </h2>
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {FEATURES.map(({ icon: Icon, title, text }) => (
            <div key={title} className="rounded-2xl border border-border bg-card p-5 shadow-card">
              <Icon className="mb-3 size-6 text-secondary" aria-hidden />
              <h3 className="font-bold">{title}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{text}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Perguntas frequentes */}
      <section aria-labelledby="perguntas" className="mx-auto mt-14 max-w-3xl px-4 sm:px-6">
        <h2 id="perguntas" className="font-display text-2xl font-extrabold sm:text-3xl">
          Perguntas frequentes
        </h2>
        <div className="mt-6 divide-y divide-border rounded-2xl border border-border bg-card shadow-card">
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
          Mais respostas sobre Mercado Pago, repasses, estornos, portaria offline, lugar marcado e cupons na{" "}
          <Link href={HELP_FOR_ORGANIZERS_HREF} className="font-semibold text-secondary underline-offset-2 hover:underline">
            Central de ajuda para organizadores
          </Link>
          .
        </p>
      </section>

      {/* Captação: quem quer conversar antes de se cadastrar. */}
      <section id="quero-vender" aria-labelledby="quero-vender-titulo" className="mx-auto mt-14 max-w-4xl scroll-mt-24 px-4 sm:px-6">
        <h2 id="quero-vender-titulo" className="font-display text-2xl font-extrabold sm:text-3xl">
          Quer vender ingressos aqui? <span className="highlight-lime">Fale com a gente</span>
        </h2>
        <p className="mb-6 mt-2 text-muted-foreground">Conte um pouco sobre seus eventos pelo WhatsApp e nossa equipe ajuda você a migrar ou começar.</p>
        <WhatsAppContactButton />
        <OrganizerOriginCapture />
      </section>

      {/* Chamada final */}
      <section className="mx-auto mt-14 max-w-7xl px-4 sm:px-6">
        <div className="relative overflow-hidden rounded-3xl bg-night px-6 py-10 text-center text-white sm:py-12">
          <div className="bg-dots pointer-events-none absolute inset-0" aria-hidden />
          <div className="relative">
            <h2 className="font-display text-2xl font-extrabold sm:text-3xl">
              Pronto para <span className="text-lime">publicar?</span>
            </h2>
            <p className="mx-auto mt-2 max-w-xl text-white/80">Crie sua conta e cadastre a organização. Se você já organiza eventos aqui, “Começar a publicar” leva direto ao seu painel.</p>
            <div className="mx-auto mt-6 flex w-fit flex-col gap-3">
              <Link href={SIGN_UP_TO_PUBLISH_HREF} className={buttonVariants({ variant: "outline", size: "lg", className: "border-white/30 bg-white/10 text-white hover:bg-white/20" })}>
                <UserPlus aria-hidden /> Criar conta
              </Link>
              <Link href={START_PUBLISHING_HREF} className={buttonVariants({ variant: "accent", size: "lg" })}>
                Começar a publicar <ArrowRight aria-hidden />
              </Link>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

/** Tabela pública de tarifas e prazos de liberação do Mercado Pago. */
const MP_COSTS_URL = "https://www.mercadopago.com.br/ajuda/33399";

function Check() {
  return <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-secondary" aria-hidden />;
}

const FAQ: [string, string][] = [
  ["Preciso ter CNPJ?", "Não. Dá para se cadastrar como pessoa física (CPF) — artistas, coletivos e produtores independentes — ou como empresa (CNPJ)."],
  [
    "Quanto tempo leva a aprovação?",
    `Até ${REVIEW_SLA}, tanto para o cadastro da organização quanto para cada evento enviado. Enquanto isso, a situação aparece como “em análise” no painel do organizador; se algo for recusado, o motivo é informado e você pode corrigir e enviar de novo.`,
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
    <p className="mt-5 inline-flex flex-wrap items-center gap-x-2 rounded-2xl bg-lime px-4 py-2 text-sm font-bold text-night" data-testid="promotion-badge">
      <span className="uppercase tracking-wide">{PROMOTION_NAME}</span>
      <span>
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
  const example = 10_000;
  const half = 5_000;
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
    <div className="mt-6 grid gap-4 lg:grid-cols-[1fr_1.1fr]">
      <div className="rounded-2xl border border-border bg-card p-6 shadow-card">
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
            Ingresso gratuito (R$ 0,00) não paga comissão.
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
      </div>
      <div className="rounded-2xl bg-night p-6 text-white shadow-card">
        <p className="text-sm font-semibold uppercase tracking-wide text-lime">Exemplos com a regra atual</p>
        <dl className="mt-4 space-y-4">
          <Example title={`Ingresso de ${formatBRL(example)}`} rows={exampleRows(rule, example, buyerPays ? what : `${formatBRL(fixed)} por ingresso`, percent)} />
          <Example title={`Meia-entrada de ${formatBRL(half)}`} rows={exampleRows(rule, half)} />
          <Example title="Ingresso gratuito" rows={[["Comissão", formatBRL(0)]]} />
        </dl>
        <p className="mt-5 text-xs text-white/70">
          “Valor para você” é antes da tarifa do Mercado Pago pelo processamento. A comissão de cada pedido fica registrada no relatório de vendas.
        </p>
      </div>
      <div className="lg:col-span-2">
        <PayoutSimulator
          rule={{ percentBps: rule.percentBps, fixedCentsPerTicket: rule.fixedCentsPerTicket, bearer: rule.bearer }}
          processingByOrganizer={rule.processingFeeBearer !== "PLATFORM"}
          fixedFeeRetainedNote={fixedRetainedNote}
        />
      </div>
    </div>
  );
}

/**
 * Linhas do exemplo com a mesma conta do checkout (computeFees): o comprador paga o
 * ingresso mais a taxa de serviço (fixo e, com bearer BUYER, o percentual); o repasse
 * perde só o percentual quando a organização o paga.
 */
function exampleRows(
  rule: Parameters<typeof computeFees>[1],
  priceCents: number,
  feeLabel?: string,
  percentLabel?: string,
): [string, string][] {
  const [line] = computeFees([{ ticketTypeId: "exemplo", unitPriceCents: priceCents, quantity: 1 }], rule).lines;
  const fromPayout = line.commissionPerUnitCents - line.serviceFeePerUnitCents;
  const rows: [string, string][] = [["O comprador paga", formatBRL(priceCents + line.serviceFeePerUnitCents)]];
  if (line.serviceFeePerUnitCents > 0) rows.push([feeLabel ? `Taxa de serviço (${feeLabel})` : "Taxa de serviço", formatBRL(line.serviceFeePerUnitCents)]);
  if (fromPayout > 0) rows.push([percentLabel ? `Comissão (${percentLabel}%)` : "Comissão", `− ${formatBRL(fromPayout)}`]);
  rows.push(["Valor para você", formatBRL(priceCents - fromPayout)]);
  return rows;
}

function Example({ title, rows }: { title: string; rows: [string, string][] }) {
  return (
    <div className="rounded-xl bg-white/5 p-4 ring-1 ring-white/10">
      <dt className="font-bold">{title}</dt>
      <dd className="mt-2 space-y-1 text-sm">
        {rows.map(([label, value], i) => (
          <div key={label} className={`flex justify-between gap-4 ${i === rows.length - 1 ? "border-t border-white/15 pt-1 font-bold text-lime" : "text-white/80"}`}>
            <span>{label}</span>
            <span className="tabular-nums">{value}</span>
          </div>
        ))}
      </dd>
    </div>
  );
}
