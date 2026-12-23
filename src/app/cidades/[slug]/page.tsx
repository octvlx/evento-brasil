import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import { Suspense } from "react";
import { connection } from "next/server";
import { ArrowRight, Search } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { CategoryChips } from "@/components/site/category-chips";
import { EventGrid, EventGridSkeleton } from "@/components/site/event-card";
import { EventShelf } from "@/components/site/event-shelf";
import { db } from "@/server/db";
import { cityCategorySlugs, cityShowcase, getPublicCity, listCategories, searchEvents, type DateFilter } from "@/server/services/catalog";
import { cn } from "@/lib/utils";
import { ExternalEventsSection } from "@/components/site/external-event-card";
import { featuredExternalEvents, countPublicExternalEvents, listPublicExternalEvents } from "@/server/services/external-events";

type CitySearch = { categoria?: string; data?: string };

// Recortes de data da página da cidade (mesmos valores do filtro de /eventos).
const PERIODS: [DateFilter, string][] = [
  ["hoje", "Hoje"],
  ["amanha", "Amanhã"],
  ["fim-de-semana", "Fim de semana"],
];

export async function generateMetadata({ params }: PageProps<"/cidades/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  await connection();
  const city = await getPublicCity(db, slug);
  if (!city) return { title: "Cidade não encontrada" };
  // Palavras que as pessoas buscam: "eventos em <cidade> hoje", "o que fazer no fim de semana".
  return {
    title: `Eventos em ${city.name} – ${city.state} hoje e no fim de semana`,
    description: `O que fazer em ${city.name} (${city.state}): shows, festas, teatro e stand-up hoje e no fim de semana. Agenda de eventos e ingressos com PIX ou cartão.`,
    alternates: { canonical: `/cidades/${city.slug}` },
  };
}

export default function CityPage({ params, searchParams }: PageProps<"/cidades/[slug]">) {
  return (
    <Suspense fallback={<div className="mx-auto max-w-7xl px-4 py-10 sm:px-6"><EventGridSkeleton count={8} /></div>}>
      <CityContent params={params} searchParams={searchParams as Promise<CitySearch>} />
    </Suspense>
  );
}

function cityHref(slug: string, q: CitySearch) {
  const params = new URLSearchParams(Object.entries(q).filter(([, v]) => v) as [string, string][]);
  const s = params.toString();
  return s ? `/cidades/${slug}?${s}` : `/cidades/${slug}`;
}

async function CityContent({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<CitySearch> }) {
  const { slug } = await params;
  const sp = await searchParams;
  await connection();
  const city = await getPublicCity(db, slug);
  if (!city) notFound();
  const [categories, withEvents] = await Promise.all([listCategories(db), cityCategorySlugs(db, slug)]);
  const categoria = categories.some((c) => c.slug === sp.categoria) ? sp.categoria : undefined;
  // Chips e links só para categorias com evento na cidade (e a ativa, se houver).
  const linkedCategories = categories.filter((c) => withEvents.has(c.slug) || c.slug === categoria);
  const data = PERIODS.find(([v]) => v === sp.data)?.[0];
  // Só a categoria: vai para a página própria da categoria na cidade (um endereço por recorte).
  if (categoria && !sp.data) permanentRedirect(`/cidades/${slug}/${categoria}`);
  const filtered = Boolean(categoria || data);

  return (
    <>
      <section className="bg-hero text-white">
        <div className="mx-auto max-w-7xl px-4 pb-8 pt-12 sm:px-6">
          <p className="text-sm font-semibold uppercase tracking-widest text-white/70">{city.state}</p>
          <h1 className="font-display text-4xl font-extrabold tracking-tight sm:text-5xl">Eventos em {city.name}</h1>
          <p className="mt-2 max-w-2xl text-white/85">
            O que fazer em {city.name} hoje, amanhã e no fim de semana: shows, festas, teatro e mais. Compre ingressos com PIX ou cartão e receba no celular.
          </p>
          {/* Busca dentro da cidade: leva a /eventos já filtrado pela cidade. */}
          <form method="get" action="/eventos" role="search" aria-label={`Buscar eventos em ${city.name}`} className="mt-5 flex max-w-xl gap-2">
            <input type="hidden" name="cidade" value={slug} />
            <label htmlFor="busca-cidade" className="sr-only">
              Buscar em {city.name}
            </label>
            <input
              id="busca-cidade"
              name="q"
              type="search"
              maxLength={80}
              placeholder={`Artista, evento ou local em ${city.name}`}
              className="h-11 min-w-0 flex-1 rounded-xl border border-white/30 bg-white/10 px-3 text-sm text-white placeholder:text-white/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
            />
            <button type="submit" className={buttonVariants({ variant: "accent" })}>
              <Search aria-hidden /> Buscar
            </button>
          </form>
          <nav aria-label="Quando" className="scrollbar-none mt-6 inline-flex max-w-full overflow-x-auto rounded-full bg-white/10 p-1 ring-1 ring-white/20 backdrop-blur">
            {[[undefined, "Tudo"] as const, ...PERIODS].map(([value, label]) => (
              <Link
                key={label}
                href={cityHref(slug, { categoria, data: value })}
                aria-current={data === value ? "page" : undefined}
                className={cn(
                  "shrink-0 whitespace-nowrap rounded-full px-4 py-1.5 text-sm font-semibold transition",
                  data === value ? "bg-white text-primary shadow" : "text-white/85 hover:bg-white/15 hover:text-white",
                )}
              >
                {label}
              </Link>
            ))}
          </nav>
          {linkedCategories.length > 0 && (
            <div className="mt-4">
              <CategoryChips tone="hero" categories={linkedCategories} active={categoria} hrefFor={(c) => (c && !data ? `/cidades/${slug}/${c}` : cityHref(slug, { categoria: c, data }))} />
            </div>
          )}
        </div>
      </section>
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
        {filtered ? <FilteredResults slug={slug} cityName={city.name} categoria={categoria} data={data} /> : <Showcase slug={slug} cityName={city.name} />}
        {!filtered && <CityAgenda slug={slug} cityName={city.name} state={city.state} categories={linkedCategories} />}
      </div>
    </>
  );
}

/**
 * Texto de apoio da cidade (SEO): o que a página oferece, em palavras que as pessoas
 * buscam, e links para as páginas de cada categoria na cidade (/cidades/<cidade>/<categoria>).
 */
function CityAgenda({ slug, cityName, state, categories }: { slug: string; cityName: string; state: string; categories: { slug: string; name: string }[] }) {
  return (
    <section aria-labelledby="agenda-cidade" className="mt-14 border-t border-border pt-8">
      <h2 id="agenda-cidade" className="font-display text-xl font-extrabold">
        Agenda de eventos em {cityName} – {state}
      </h2>
      <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
        Veja o que está rolando em {cityName}: a agenda reúne os eventos com ingressos na TICKET24 e outros eventos da cidade, com data, local e preço. Filtre por hoje, amanhã ou
        fim de semana e pague com PIX ou cartão; o ingresso chega no celular com QR Code para a entrada.
      </p>
      {categories.length > 0 && (
        <nav aria-label={`Categorias em ${cityName}`} className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-sm">
          {categories.map((c) => (
            <Link key={c.slug} href={`/cidades/${slug}/${c.slug}`} className="font-semibold text-secondary hover:underline">
              {c.name} em {cityName}
            </Link>
          ))}
        </nav>
      )}
    </section>
  );
}

async function Showcase({ slug, cityName }: { slug: string; cityName: string }) {
  const city = await db.city.findUnique({ where: { slug }, select: { id: true } });
  const [{ total, featured, shelves }, externalFeatured, external, externalTotal] = await Promise.all([
    cityShowcase(db, slug),
    city ? featuredExternalEvents(db, { cityId: city.id, limit: 5 }) : [],
    city ? listPublicExternalEvents(db, { cityId: city.id, take: 8 }) : [],
    // A lista mostra só os 8 primeiros; o número da página conta todos, como em /cidades.
    city ? countPublicExternalEvents(db, { cityId: city.id }) : 0,
  ]);
  if (!total && !external.length) return <EventGrid events={[]} emptyText={`Ainda não há eventos publicados em ${cityName}. Volte em breve!`} />;
  const count = total + externalTotal;
  return (
    <>
      <p className="mb-8 text-muted-foreground">{count === 1 ? "1 evento publicado" : `${count} eventos publicados`}</p>
      {(featured.length > 0 || externalFeatured.length > 0) && <EventShelf id="destaques" title={`Em destaque em ${cityName}`} events={featured} externalEvents={externalFeatured} />}
      {shelves.map((s) => (
        <EventShelf key={s.category.slug} id={s.category.slug} title={s.category.name} count={s.total} href={`/cidades/${slug}/${s.category.slug}`} events={s.events} />
      ))}
      <ExternalEventsSection events={external} title={total ? `Também em ${cityName} (ingressos em outros sites)` : `Em ${cityName} (ingressos em outros sites)`} />
      <div className="mt-12 text-center">
        <Link href={`/eventos?cidade=${slug}`} className={buttonVariants({ variant: "outline" })}>
          Buscar com mais filtros <ArrowRight aria-hidden />
        </Link>
      </div>
    </>
  );
}

async function FilteredResults({ slug, cityName, categoria, data }: { slug: string; cityName: string; categoria?: string; data?: DateFilter }) {
  const city = await db.city.findUnique({ where: { slug }, select: { id: true } });
  const [res, external, externalTotal] = await Promise.all([
    searchEvents(db, { citySlug: slug, categorySlug: categoria, date: data }),
    // Mesmos filtros nos externos (com categoria nenhum aparece: a fonte não informa).
    city ? listPublicExternalEvents(db, { cityId: city.id, categorySlug: categoria, date: data, take: 12 }) : [],
    city ? countPublicExternalEvents(db, { cityId: city.id, categorySlug: categoria, date: data }) : 0,
  ]);
  const more = new URLSearchParams(Object.entries({ cidade: slug, categoria, data }).filter(([, v]) => v) as [string, string][]);
  const found = res.total + externalTotal;
  return (
    <>
      <p className="mb-6 text-muted-foreground" aria-live="polite">
        {found === 1 ? "1 evento encontrado" : `${found} eventos encontrados`}
      </p>
      {(res.total > 0 || !external.length) && <EventGrid events={res.events} emptyText={`Nenhum evento em ${cityName} com esses filtros. Tente outro dia ou categoria.`} />}
      <ExternalEventsSection events={external} title={res.total ? `Também em ${cityName} (ingressos em outros sites)` : `Em ${cityName} (ingressos em outros sites)`} />
      {(res.pageCount > 1 || externalTotal > external.length) && (
        <div className="mt-10 text-center">
          <Link href={`/eventos?${more}`} className={buttonVariants({ variant: "outline" })}>
            Ver todos os {found} eventos <ArrowRight aria-hidden />
          </Link>
        </div>
      )}
    </>
  );
}

