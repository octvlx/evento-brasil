import type { Metadata } from "next";
import Link from "next/link";
import { Suspense, cache } from "react";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { ArrowRight, BadgePercent, Building2, Megaphone, QrCode, ShieldCheck, Zap } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { EventCard, EventGrid, EventGridSkeleton } from "@/components/site/event-card";
import { ExternalEventCard } from "@/components/site/external-event-card";
import { FullRowsGrid } from "@/components/site/full-rows-grid";
import { CategoryChips } from "@/components/site/category-chips";
import { SmartEventSearch } from "@/components/site/smart-event-search";
import { EventCarousel } from "@/components/site/event-carousel";
import { commissionHeadline } from "@/features/fees/policy";
import { BRAND } from "@/lib/brand";
import { PUBLISH_EVENT_INFO_HREF } from "@/lib/help-links";
import { formatBRL } from "@/lib/money";
import { CITY_COOKIE, CITY_SOURCE_COOKIE } from "@/lib/city-preference";
import { UseLocationButton } from "@/components/site/use-location-button";
import { jsonLdHtml, siteJsonLd } from "@/lib/structured-data";
import { cn } from "@/lib/utils";
import { db } from "@/server/db";
import { recommendedEvents } from "@/server/services/catalog";
import {
  cachedCategories,
  cachedEventsInCity,
  cachedExternalEventsInCity,
  cachedFeaturedEvents,
  cachedFeaturedExternalEvents,
  cachedFeaturedOrganizers,
  cachedPlatformCommissionRule,
  cachedPublicCity,
  cachedWeekendEvents,
  cachedWeekendExternalEvents,
} from "@/server/services/public-cache";
import { getCurrentUser } from "@/server/auth/current";

// Título e descrição com o que as pessoas buscam ("ingressos", "shows", "festas", "o que
// fazer hoje/no fim de semana"); o endereço canônico fica sem ?cidade etc.
const HOME_TITLE = `Ingressos para shows, festas e eventos na sua cidade | ${BRAND.name}`;
const HOME_DESCRIPTION = "Ingressos para shows, festas, teatro e stand-up na sua cidade. Veja o que fazer hoje e no fim de semana e pague com PIX ou cartão.";
export const metadata: Metadata = {
  title: { absolute: HOME_TITLE },
  description: HOME_DESCRIPTION,
  alternates: { canonical: "/" },
  openGraph: { type: "website", locale: "pt_BR", siteName: BRAND.name, title: HOME_TITLE, description: HOME_DESCRIPTION, url: "/" },
};

export default function HomePage() {
  return (
    <>
      {/* Nome e logo do site nos resultados do Google. */}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdHtml(siteJsonLd()) }} />
      {/* 1. Destaques logo abaixo do header, com uma introdução de uma linha. */}
      <section aria-labelledby="destaques-titulo" className="mx-auto max-w-7xl px-4 pt-6 sm:px-6 sm:pt-8">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
          <div className="min-w-0 basis-full sm:flex-1 sm:basis-auto">
            {/* Um H1 só: a linha pequena diz o que o site é (palavras de busca); a grande é a chamada da marca. */}
            <h1>
              {/* No celular, sem "perto de você": a linha cabe inteira, sem sobrar palavra sozinha. */}
              <span className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Ingressos para shows, festas e eventos<span className="hidden sm:inline"> perto de você</span>
              </span>
              <span className="mt-1 block font-display text-xl font-extrabold leading-tight sm:text-[2rem]">
                Qual é o <span className="highlight-lime">rolê</span> de hoje?
              </span>
            </h1>
            <h2 id="destaques-titulo" className="mt-1.5 text-sm font-semibold text-muted-foreground">
              Em destaque <span className="font-normal">· seleção da TICKET24</span>
            </h2>
          </div>
          {/* Celular: botão e "Ver todos" numa linha abaixo do título; a partir do tablet, no topo à direita. */}
          <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:shrink-0 sm:flex-col sm:items-end sm:self-stretch">
            <Link href={PUBLISH_EVENT_INFO_HREF} className={buttonVariants({ variant: "accent", size: "sm" })}>
              <Megaphone aria-hidden /> Publique seu evento
            </Link>
            <Link href="/eventos" className="flex items-center gap-1 text-sm font-semibold text-secondary hover:underline">
              Ver todos <ArrowRight className="size-4" aria-hidden />
            </Link>
          </div>
        </div>
        <Suspense fallback={<CarouselSkeleton />}>
          <Featured />
        </Suspense>
      </section>

      {/* 2. Busca compacta: um campo só (artista, evento, cidade, local ou "Rock em São Paulo"). */}
      <section aria-labelledby="busca-titulo" className="mx-auto mt-6 max-w-7xl px-4 sm:px-6">
        {/* Sem overflow-hidden: cortaria a lista de sugestões, que passa da borda do bloco. */}
        <div className="bg-hero relative rounded-3xl px-3 py-3 sm:px-5 sm:py-4">
          <div className="bg-dots pointer-events-none absolute inset-0 rounded-3xl" aria-hidden />
          <p className="relative mx-auto mb-2 max-w-3xl font-display text-base font-bold leading-tight text-white sm:text-lg">
            Encontre seu <span className="text-lime">próximo evento</span>
          </p>
          <h2 id="busca-titulo" className="sr-only">
            Buscar eventos
          </h2>
          <Suspense fallback={<div className="mx-auto h-12 max-w-3xl rounded-xl bg-white/15" />}>
            <SmartEventSearch variant="page" label="Buscar eventos, artistas, cidades ou locais" className="relative mx-auto max-w-3xl" />
          </Suspense>
          <div className="relative mx-auto mt-2.5 max-w-3xl">
            <Suspense fallback={<div className="h-9" />}>
              <HeroCategories />
            </Suspense>
          </div>
        </div>
      </section>

      <Suspense fallback={null}>
        <NearbySection />
      </Suspense>

      <Suspense fallback={null}>
        <Recommended />
      </Suspense>

      <Section title="Neste fim de semana" subtitle="De sexta a domingo" href="/eventos?data=fim-de-semana">
        <Suspense fallback={<EventGridSkeleton />}>
          <Weekend />
        </Suspense>
      </Section>

      <Suspense fallback={null}>
        <FeaturedOrganizers />
      </Suspense>

      <section className="mx-auto mt-16 max-w-7xl px-4 sm:px-6">
        <div className="grid gap-4 sm:grid-cols-3">
          {[
            { icon: Zap, title: "PIX na hora", text: "Pague com PIX ou cartão e receba o ingresso assim que o pagamento é confirmado." },
            { icon: QrCode, title: "QR Code dinâmico", text: "O código do ingresso muda o tempo todo no seu celular, e print não entra. Mais proteção contra cambismo e golpes." },
            { icon: ShieldCheck, title: "Compra transparente", text: "Taxas exibidas antes do pagamento e política de reembolso clara em cada evento." },
          ].map(({ icon: Icon, title, text }) => (
            <div key={title} className="rounded-2xl border border-border bg-card p-5 shadow-card">
              <span className="mb-3 grid size-10 place-items-center rounded-xl bg-night text-lime">
                <Icon className="size-5" aria-hidden />
              </span>
              <h3 className="font-bold">{title}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mx-auto mt-16 max-w-7xl px-4 sm:px-6">
        <div className="bg-hero relative overflow-hidden rounded-3xl p-8 text-white sm:p-12">
          <div className="bg-dots pointer-events-none absolute inset-0 rounded-3xl" aria-hidden />
          <div className="relative max-w-2xl">
            <p className="mb-3 inline-flex items-center gap-2 text-sm font-semibold text-lime">
              <BadgePercent className="size-4" aria-hidden /> Para produtores, casas e coletivos
            </p>
            <h2 className="font-display text-2xl font-extrabold leading-tight sm:text-4xl">Venda ingressos com repasse transparente</h2>
            <p className="mt-3 text-white/80">
              Publique seu evento, receba via PIX e cartão, acompanhe vendas em tempo real e faça o check-in pelo celular.{" "}
              <Suspense fallback={null}>
                <CommissionSummary />
              </Suspense>
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <Link href="/organizador/cadastro" className={buttonVariants({ variant: "accent", size: "lg" })}>
                Quero vender ingressos <ArrowRight aria-hidden />
              </Link>
              <Link href={`${PUBLISH_EVENT_INFO_HREF}#taxas`} className={buttonVariants({ variant: "outline", size: "lg", className: "border-white/30 bg-white/10 text-white hover:bg-white/20" })}>
                Ver taxas
              </Link>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

function Section({ title, subtitle, href, action, children }: { title: string; subtitle?: string; href?: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="mx-auto mt-14 max-w-7xl px-4 sm:px-6">
      <div className="mb-5 flex items-end justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-extrabold sm:text-2xl">{title}</h2>
          {subtitle && <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>}
          {action}
        </div>
        {href && (
          <Link href={href} className="flex shrink-0 items-center gap-1 text-sm font-semibold text-secondary hover:underline">
            Ver todos <ArrowRight className="size-4" aria-hidden />
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

async function HeroCategories() {
  await connection();
  const categories = await cachedCategories();
  return <CategoryChips tone="hero" compact categories={categories} hrefFor={(slug) => (slug ? `/eventos?categoria=${slug}` : "/eventos")} />;
}

// Largura do card por breakpoint (1 / 2 / 3 / 4 por tela), para o srcset da capa.
const CAROUSEL_IMAGE_SIZES = "(min-width: 1280px) 300px, (min-width: 1024px) 33vw, (min-width: 768px) 50vw, 100vw";

/** Carrossel de destaques: até 99 eventos (nativos e externos), do mais próximo ao mais distante. */
const FEATURED_MAX = 99;

// Sem repetição entre seções: cada seção pula o que já aparece acima dela. Os dados de
// cada seção são calculados uma vez por requisição (cache do React) e reaproveitados
// pelas seções de baixo, que carregam em paralelo (Suspense) sem consultar de novo.
// Do carrossel conta só a primeira tela (FEATURED_VISIBLE cards): o resto está escondido
// e, com quase tudo em destaque, excluir os 99 esvaziaria as outras seções.
const FEATURED_VISIBLE = 4;
const NEARBY_MAX = 4;
type Shown = { native: Set<string>; external: Set<string> };
const without = <T extends { slug: string }>(list: T[], skip: Set<string>, max: number) => list.filter((e) => !skip.has(e.slug)).slice(0, max);

const featuredItems = cache(async () => {
  await connection();
  // Mesmos critérios de antes: destaque, publicado, de organização aprovada e não encerrado.
  // Destaques externos (publicados e visíveis) entram junto, por data, e levam ao link externo.
  const [events, external] = await Promise.all([cachedFeaturedEvents(FEATURED_MAX), cachedFeaturedExternalEvents(FEATURED_MAX)]);
  return [...events.map((e) => ({ kind: "native" as const, at: e.startsAt.getTime(), e })), ...external.map((e) => ({ kind: "external" as const, at: e.startsAt.getTime(), e }))]
    .sort((a, b) => a.at - b.at)
    .slice(0, FEATURED_MAX);
});

/** O que a primeira tela do carrossel mostra. */
const featuredShown = cache(async (): Promise<Shown> => {
  const first = (await featuredItems()).slice(0, FEATURED_VISIBLE);
  return { native: new Set(first.filter((i) => i.kind === "native").map((i) => i.e.slug)), external: new Set(first.filter((i) => i.kind === "external").map((i) => i.e.slug)) };
});

const nearbyData = cache(async () => {
  const jar = await cookies();
  const slug = jar.get(CITY_COOKIE)?.value;
  const fromLocation = jar.get(CITY_SOURCE_COOKIE)?.value === "localizacao";
  await connection();
  // Só slug com cara de slug vira chave do cache compartilhado (cookie é do visitante).
  const city = slug && /^[a-z0-9-]{1,120}$/.test(slug) ? await cachedPublicCity(slug) : null;
  const target = city ?? (await cachedPublicCity("sao-paulo-sp"));
  if (!target) return { city, target, fromLocation, events: [], external: [] };
  const skip = await featuredShown();
  // Busca a mais o que pode ser pulado, para a seção não ficar menor por causa do carrossel.
  const events = without(await cachedEventsInCity(target.slug, NEARBY_MAX + skip.native.size), skip.native, NEARBY_MAX);
  // Completa com eventos externos publicados da cidade (cidade só com externos não aparece vazia).
  const external =
    events.length < NEARBY_MAX
      ? without(await cachedExternalEventsInCity(target.id, NEARBY_MAX - events.length + skip.external.size), skip.external, NEARBY_MAX - events.length)
      : [];
  return { city, target, fromLocation, events, external };
});

async function Featured() {
  const items = await featuredItems();
  if (!items.length) return <EventGrid events={[]} emptyText="Nenhum evento em destaque no momento." />;
  return (
    <EventCarousel label="Eventos em destaque">
      {items.map((it, i) =>
        it.kind === "native" ? (
          <EventCard key={it.e.slug} event={it.e} priority={i < 4} imageSizes={CAROUSEL_IMAGE_SIZES} className="h-full" />
        ) : (
          <ExternalEventCard key={`ext-${it.e.slug}`} event={it.e} outbound imageSizes={CAROUSEL_IMAGE_SIZES} className="h-full" />
        ),
      )}
    </EventCarousel>
  );
}

async function NearbySection() {
  const { city, target, fromLocation, events, external } = await nearbyData();
  const locate = <UseLocationButton className="mt-3" />;
  if (!target)
    return (
      <Section title="Perto de você" subtitle="Use sua localização ou escolha a cidade na busca" action={locate}>
        {null}
      </Section>
    );
  const subtitle = !city ? "Use sua localização ou escolha a cidade na busca" : fromLocation ? "Com base na sua localização" : "Com base na cidade escolhida";
  return (
    <Section title={`Perto de você em ${target.name}`} subtitle={subtitle} href={`/cidades/${target.slug}`} action={locate}>
      {external.length ? (
        <FullRowsGrid>
          {events.map((e) => (
            <EventCard key={e.slug} event={e} />
          ))}
          {external.map((e) => (
            <ExternalEventCard key={`ext-${e.slug}`} event={e} />
          ))}
        </FullRowsGrid>
      ) : (
        <EventGrid events={events} emptyText={`Ainda não há eventos publicados em ${target.name}.`} />
      )}
    </Section>
  );
}

/** Para quem já comprou: eventos das mesmas categorias e cidades (some sem histórico). */
async function Recommended() {
  const user = await getCurrentUser();
  if (!user) return null;
  const events = await recommendedEvents(db, user.id);
  if (!events.length) return null;
  return (
    <Section title="Recomendados para você" subtitle="Com base nos eventos que você já comprou" href="/eventos">
      <EventGrid events={events} emptyText="" />
    </Section>
  );
}

/** Organizadores com mais eventos no ar, com link para o perfil público. */
/** Mesma regra de plataforma vigente que /publique-seu-evento#taxas mostra (o admin pode alterá-la). */
async function CommissionSummary() {
  await connection();
  const rule = await cachedPlatformCommissionRule();
  if (!rule) return null;
  // O valor fixo é sempre do comprador; o percentual, de quem a regra disser.
  const how =
    rule.bearer === "BUYER"
      ? `${commissionHeadline(rule)}, paga pelo comprador como taxa de serviço`
      : rule.fixedCentsPerTicket > 0
        ? `${commissionHeadline({ ...rule, fixedCentsPerTicket: 0 }).replace(" por ingresso", "")} descontada do seu repasse, mais ${formatBRL(rule.fixedCentsPerTicket)} por ingresso pagos pelo comprador como taxa de serviço`
        : `${commissionHeadline(rule)}, descontada do seu repasse`;
  return <>Comissão padrão de {how} — ingressos gratuitos não pagam comissão.</>;
}

async function FeaturedOrganizers() {
  await connection();
  const orgs = await cachedFeaturedOrganizers();
  if (!orgs.length) return null;
  return (
    <Section title="Organizadores em destaque" subtitle="Quem tem mais eventos no ar agora">
      <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {orgs.map((o) => (
          <li key={o.id}>
            <Link href={`/organizadores/${o.slug}`} className="flex h-full flex-col items-center gap-2 rounded-2xl border border-border bg-card p-4 text-center shadow-card hover:border-secondary">
              {o.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- logo enviado pelo organizador (URL do armazenamento)
                <img src={o.logoUrl} alt="" className="size-14 rounded-xl object-cover" />
              ) : (
                <span className="grid size-14 place-items-center rounded-xl bg-night text-lime">
                  <Building2 className="size-6" aria-hidden />
                </span>
              )}
              <span className="line-clamp-2 text-sm font-semibold">{o.name}</span>
              <span className="text-xs text-muted-foreground">{o.upcoming === 1 ? "1 evento" : `${o.upcoming} eventos`}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Section>
  );
}

async function Weekend() {
  await connection();
  // Pula o que já aparece na primeira tela do carrossel e em "Perto de você".
  const [featured, nearby] = await Promise.all([featuredShown(), nearbyData()]);
  const skipNative = new Set([...featured.native, ...nearby.events.map((e) => e.slug)]);
  const skipExternal = new Set([...featured.external, ...nearby.external.map((e) => e.slug)]);
  const events = without(await cachedWeekendEvents(WEEKEND_MAX + skipNative.size), skipNative, WEEKEND_MAX);
  // Completa com eventos externos publicados do mesmo fim de semana (mesma janela de /eventos?data=fim-de-semana).
  const external =
    events.length < WEEKEND_MAX
      ? without(await cachedWeekendExternalEvents(WEEKEND_MAX - events.length + skipExternal.size), skipExternal, WEEKEND_MAX - events.length)
      : [];
  if (!external.length) return <EventGrid events={events} emptyText="Nenhum evento neste fim de semana ainda." />;
  return (
    <FullRowsGrid>
      {events.map((e) => (
        <EventCard key={e.slug} event={e} />
      ))}
      {external.map((e) => (
        <ExternalEventCard key={`ext-${e.slug}`} event={e} />
      ))}
    </FullRowsGrid>
  );
}

const WEEKEND_MAX = 8;

/** Mesma altura do carrossel (cards + linha de controles): sem salto ao carregar. */
function CarouselSkeleton() {
  return (
    <div aria-busy="true" aria-label="Carregando destaques">
      <div className="flex gap-5 overflow-hidden pb-1">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className={cn("w-full shrink-0 overflow-hidden rounded-2xl border border-border md:w-[calc((100%-1.25rem)/2)] lg:w-[calc((100%-2.5rem)/3)] xl:w-[calc((100%-3.75rem)/4)]", ["", "hidden md:block", "hidden lg:block", "hidden xl:block"][i])}>
            <div className="aspect-[16/10] animate-pulse bg-muted" />
            <div className="space-y-2 p-4">
              <div className="h-3 w-1/3 animate-pulse rounded bg-muted" />
              <div className="h-5 w-4/5 animate-pulse rounded bg-muted" />
              <div className="h-3 w-1/2 animate-pulse rounded bg-muted" />
              <div className="h-9" />
            </div>
          </div>
        ))}
      </div>
      <div className="mt-4 h-8" />
    </div>
  );
}
