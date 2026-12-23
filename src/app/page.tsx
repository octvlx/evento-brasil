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
import { PublishEventLink } from "@/components/site/publish-event-link";
import { commissionHeadline, PROMOTION_NAME, promotionLastDay } from "@/features/fees/policy";
import { formatDateShort } from "@/lib/datetime";
import { BRAND } from "@/lib/brand";
import { PUBLISH_EVENT_INFO_HREF } from "@/lib/help-links";
import { formatBRL } from "@/lib/money";
import { CITY_COOKIE, CITY_SOURCE_COOKIE } from "@/lib/city-preference";
import { UseLocationButton } from "@/components/site/use-location-button";
import { jsonLdHtml, siteJsonLd } from "@/lib/structured-data";
import { cn } from "@/lib/utils";
import { PlatformPixel } from "@/features/tracking/platform-pixel";
import { db } from "@/server/db";
import { recommendedEvents } from "@/server/services/catalog";
import { FEATURED_INITIAL, featuredList, featuredSlides } from "@/features/home/featured";
import { moreFeaturedSlides } from "@/features/home/actions";
import {
  cachedBusiestCitySlug,
  cachedCategories,
  cachedEventsInCity,
  cachedExternalEventsInCity,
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
      <PlatformPixel />
      {/* 1. Apresentação, destaques e busca. No celular a busca vem antes dos destaques: o
          cabeçalho de lá só tem a lupa, e o carrossel empurraria o campo para a segunda tela. */}
      <div className="mx-auto flex max-w-7xl flex-col px-4 pt-6 sm:px-6 sm:pt-8">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 max-md:-order-2">
          {/* Um H1 só: a linha pequena diz o que o site é (palavras de busca); a grande é a chamada da marca. */}
          <h1 className="min-w-0 basis-full sm:flex-1 sm:basis-auto">
            {/* No celular, sem "perto de você": a linha cabe inteira, sem sobrar palavra sozinha. */}
            <span className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Ingressos para shows, festas e eventos<span className="hidden sm:inline"> perto de você</span>
            </span>
            <span className="mt-1 block font-display text-xl font-extrabold leading-tight sm:text-[2rem]">
              Qual é o <span className="highlight-lime">rolê</span> de hoje?
            </span>
          </h1>
          <PublishEventLink className={cn(buttonVariants({ size: "sm" }), "group h-10 px-4")}>
            <Megaphone className="text-lime" aria-hidden /> Publique seu evento
            <ArrowRight className="transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" aria-hidden />
          </PublishEventLink>
        </div>

        <section aria-labelledby="destaques-titulo" className="mt-6 sm:mt-1.5">
          <div className="mb-3 flex items-end justify-between gap-4 sm:mb-4">
            <h2 id="destaques-titulo" className="text-sm font-semibold text-muted-foreground">
              Em destaque <span className="font-normal">· seleção da TICKET24</span>
            </h2>
            <Link href="/eventos" className="flex shrink-0 items-center gap-1 text-sm font-semibold text-secondary hover:underline">
              Ver todos <ArrowRight className="size-4" aria-hidden />
            </Link>
          </div>
          <Suspense fallback={<CarouselSkeleton />}>
            <Featured />
          </Suspense>
        </section>

        {/* Busca compacta: um campo só (artista, evento, cidade, local ou "Rock em São Paulo"). */}
        <section aria-labelledby="busca-titulo" className="mt-4 max-md:-order-1 sm:mt-6">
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
      </div>

      <Suspense fallback={null}>
        <NearbySection />
      </Suspense>

      <Suspense fallback={null}>
        <Recommended />
      </Suspense>

      <Section title="Neste fim de semana" subtitle="De sexta a domingo" href="/eventos?data=fim-de-semana">
        <Suspense fallback={<EventGridSkeleton rail />}>
          <Weekend />
        </Suspense>
      </Section>

      <Suspense fallback={null}>
        <FeaturedOrganizers />
      </Suspense>

      <section className="mx-auto mt-10 max-w-7xl px-4 sm:mt-16 sm:px-6">
        <div className="grid gap-3 sm:grid-cols-3 sm:gap-4">
          {[
            { icon: Zap, title: "PIX na hora", text: "Pague com PIX ou cartão e receba o ingresso assim que o pagamento é confirmado." },
            { icon: QrCode, title: "QR Code dinâmico", text: "O código do ingresso muda o tempo todo no seu celular: mais proteção contra cambismo e golpes. Alguns eventos também aceitam o PDF; a página do evento informa." },
            { icon: ShieldCheck, title: "Compra transparente", text: "Taxas exibidas antes do pagamento e política de reembolso clara em cada evento." },
          ].map(({ icon: Icon, title, text }) => (
            <div key={title} className="flex gap-3 rounded-2xl border border-border bg-card p-4 shadow-card sm:block sm:p-5">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-night text-lime">
                <Icon className="size-5" aria-hidden />
              </span>
              <div className="sm:mt-3">
                <h3 className="font-bold">{title}</h3>
                <p className="mt-1 text-sm text-muted-foreground">{text}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="mx-auto mt-10 max-w-7xl px-4 sm:mt-16 sm:px-6">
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
              <Link href={PUBLISH_EVENT_INFO_HREF} className={buttonVariants({ variant: "accent", size: "lg" })}>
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
    <section className="mx-auto mt-10 max-w-7xl px-4 sm:mt-14 sm:px-6">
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
  return featuredList();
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
  // Sem cidade escolhida: a que tem mais eventos no ar (não usa o IP: a política de
  // privacidade só prevê localização quando a pessoa toca em "Usar minha localização").
  const busiest = city ? null : await cachedBusiestCitySlug();
  const target = city ?? (busiest ? await cachedPublicCity(busiest) : null);
  if (!target) return { city, target, fromLocation, events: [], external: [] };
  const skip = await featuredShown();
  // Busca a mais o que pode ser pulado, para a seção não ficar menor por causa do carrossel.
  const cityEvents = await cachedEventsInCity(target.slug, NEARBY_MAX + skip.native.size);
  const events = without(cityEvents, skip.native, NEARBY_MAX);
  // Completa com eventos externos publicados da cidade (cidade só com externos não aparece vazia).
  const cityExternal = events.length < NEARBY_MAX ? await cachedExternalEventsInCity(target.id, NEARBY_MAX - events.length + skip.external.size) : [];
  const external = without(cityExternal, skip.external, NEARBY_MAX - events.length);
  // Tudo o que a cidade tem já está no carrossel: repete aqui em vez de dizer que não há eventos.
  if (!events.length && !external.length) {
    const repeated = cityEvents.slice(0, NEARBY_MAX);
    return { city, target, fromLocation, events: repeated, external: cityExternal.slice(0, NEARBY_MAX - repeated.length) };
  }
  return { city, target, fromLocation, events, external };
});

async function Featured() {
  const items = await featuredItems();
  if (!items.length) return <EventGrid events={[]} emptyText="Nenhum evento em destaque no momento." />;
  return (
    // Só os primeiros cards no HTML (antes, até 99): o resto o navegador busca depois.
    <EventCarousel label="Eventos em destaque" loadMore={items.length > FEATURED_INITIAL ? moreFeaturedSlides : undefined}>
      {featuredSlides(items.slice(0, FEATURED_INITIAL))}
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
        <EventGrid rail events={events} emptyText={`Ainda não há eventos publicados em ${target.name}.`} />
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
      <EventGrid rail events={events} emptyText="" />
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
    rule.percentBps === 0 && rule.fixedCentsPerTicket > 0
      ? `0% de comissão para a organização: só ${formatBRL(rule.fixedCentsPerTicket)} por ingresso, pagos pelo comprador como taxa de serviço`
      : rule.bearer === "BUYER"
      ? `${commissionHeadline(rule)}, paga pelo comprador como taxa de serviço`
      : rule.fixedCentsPerTicket > 0
        ? `${commissionHeadline({ ...rule, fixedCentsPerTicket: 0 }).replace(" por ingresso", "")} descontada do seu repasse, mais ${formatBRL(rule.fixedCentsPerTicket)} por ingresso pagos pelo comprador como taxa de serviço`
        : `${commissionHeadline(rule)}, descontada do seu repasse`;
  if (rule.activeTo) {
    return (
      <>
        <strong className="font-semibold text-lime">
          {PROMOTION_NAME} até {formatDateShort(promotionLastDay(rule.activeTo))}:
        </strong>{" "}
        {how} — ingressos gratuitos não pagam comissão.
      </>
    );
  }
  return <>{rule.percentBps === 0 ? `${how[0].toUpperCase()}${how.slice(1)}` : `Comissão padrão de ${how}`} — ingressos gratuitos não pagam comissão.</>;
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
  if (!external.length) return <EventGrid rail events={events} emptyText="Nenhum evento neste fim de semana ainda." />;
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
      <div className="flex gap-3 overflow-hidden pb-1 md:gap-5">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className={cn("w-[70%] shrink-0 overflow-hidden rounded-2xl border border-border sm:w-[45%] md:w-[calc((100%-1.25rem)/2)] lg:w-[calc((100%-2.5rem)/3)] xl:w-[calc((100%-3.75rem)/4)]", ["", "", "hidden lg:block", "hidden xl:block"][i])}>
            <div className="aspect-square animate-pulse bg-muted" />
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
