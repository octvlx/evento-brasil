import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { SlidersHorizontal } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Select } from "@/components/ui/primitives";
import { EventGrid, EventGridSkeleton } from "@/components/site/event-card";
import { ExternalEventsSection } from "@/components/site/external-event-card";
import { pagePublicExternalEvents } from "@/server/services/external-events";
import { db } from "@/server/db";
import { BackButton } from "@/components/site/back-button";
import { SmartEventSearch } from "@/components/site/smart-event-search";
import { cityLabel } from "@/lib/search-query";
import { categoriesOfRequest, customDateRange, publicCitiesOfRequest, searchEvents, type DateFilter, type PriceFilter, type SortOrder } from "@/server/services/catalog";
import { CUSTOM_PERIOD, DateFilterField } from "@/components/site/date-filter-field";
import { FiltersForm } from "@/components/site/filters-form";
import { planSearch, type SearchPlan } from "@/server/services/search";
import { DEFAULT_OG_IMAGE } from "@/lib/site";
import { UFS } from "@/lib/br";

const EVENTS_TITLE = "Eventos e ingressos em todo o Brasil";
const EVENTS_DESCRIPTION = "Agenda de shows, festas, teatro e stand-up em todo o Brasil. Busque por cidade, categoria, data e preço e compre ingressos com PIX ou cartão.";

// searchParams só é lido aqui (generateMetadata), nunca no nível da página.
export async function generateMetadata({ searchParams }: PageProps<"/eventos">): Promise<Metadata> {
  const sp = await searchParams;
  const filtered = Object.keys(sp).length > 0;
  return {
    title: EVENTS_TITLE,
    description: EVENTS_DESCRIPTION,
    alternates: { canonical: "/eventos" },
    openGraph: { type: "website", title: EVENTS_TITLE, description: EVENTS_DESCRIPTION, url: "/eventos", images: [DEFAULT_OG_IMAGE] },
    ...(filtered ? { robots: { index: false, follow: true } } : {}),
  };
}

const DATE_OPTIONS: [DateFilter, string][] = [
  ["hoje", "Hoje"],
  ["amanha", "Amanhã"],
  ["fim-de-semana", "Fim de semana"],
  ["7-dias", "Próximos 7 dias"],
  ["30-dias", "Próximos 30 dias"],
];
const PRICE_OPTIONS: [PriceFilter, string][] = [
  ["gratis", "Gratuito"],
  ["ate-50", "Até R$ 50"],
  ["50-150", "R$ 50 a R$ 150"],
  ["150-mais", "Acima de R$ 150"],
];

const SORT_OPTIONS: [SortOrder, string][] = [
  ["relevancia", "Mais relevantes"],
  ["data", "Data mais próxima"],
  ["preco-menor", "Menor preço"],
  ["preco-maior", "Maior preço"],
];

type Search = { q?: string; cidade?: string; categoria?: string; data?: string; de?: string; ate?: string; preco?: string; ordem?: string; pagina?: string; externos?: string };

export default function EventsPage({ searchParams }: PageProps<"/eventos">) {
  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
      <BackButton className="-ml-2 mb-3" />
      <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">Explorar eventos e ingressos</h1>
      {/* No desktop a busca fica no header; no celular, aqui (o header só tem a lupa). */}
      <Suspense fallback={<div className="mt-4 h-12 rounded-xl bg-muted md:hidden" />}>
        <SmartEventSearch variant="page" label="Buscar eventos, artistas, cidades ou locais" className="mt-4 md:hidden" />
      </Suspense>
      <Suspense fallback={<div className="mt-4 h-11 rounded-xl bg-muted sm:mt-6 sm:h-24 sm:rounded-2xl" />}>
        <Filters searchParams={searchParams as Promise<Search>} />
      </Suspense>
      <div className="mt-8">
        <Suspense fallback={<EventGridSkeleton count={8} />}>
          <Results searchParams={searchParams as Promise<Search>} />
        </Suspense>
      </div>
    </div>
  );
}

const pick = <T extends string>(v: string | undefined, options: [T, string][]) => options.find(([k]) => k === v)?.[0];

async function Filters({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  // Cidades com evento no ar agora: lidas a cada pedido.
  await connection();
  // Mesma leitura de cidades e categorias que planSearch usa (uma vez por requisição).
  const [cities, categories, plan] = await Promise.all([publicCitiesOfRequest(db), categoriesOfRequest(db), planSearch(db, sp.q, sp.cidade || undefined)]);
  const period = customDateRange(sp.de, sp.ate);
  const active = [plan.city?.slug ?? sp.cidade, sp.categoria, period ? CUSTOM_PERIOD : pick(sp.data, DATE_OPTIONS), pick(sp.preco, PRICE_OPTIONS), pick(sp.ordem, SORT_OPTIONS)].filter(Boolean).length;
  return (
    // O texto da busca vem do campo inteligente; aqui ele só acompanha os filtros.
    <FiltersForm active={active}>
      {sp.q && <input type="hidden" name="q" value={sp.q} />}
      <Select name="cidade" defaultValue={plan.city?.slug ?? sp.cidade ?? ""} aria-label="Cidade">
        <option value="">Todas as cidades</option>
        {UFS.map((uf) => {
          const list = cities.filter((c) => c.state === uf.uf);
          return list.length ? (
            <optgroup key={uf.uf} label={`${uf.name} (${uf.uf})`}>
              {list.map((c) => (
                <option key={c.slug} value={c.slug}>
                  {c.name}
                </option>
              ))}
            </optgroup>
          ) : null;
        })}
      </Select>
      <Select name="categoria" defaultValue={sp.categoria ?? ""} aria-label="Categoria">
        <option value="">Todas as categorias</option>
        {categories.map((c) => (
          <option key={c.slug} value={c.slug}>
            {c.name}
          </option>
        ))}
      </Select>
      <DateFilterField
        options={DATE_OPTIONS}
        defaultValue={period ? CUSTOM_PERIOD : (pick(sp.data, DATE_OPTIONS) ?? "")}
        de={sp.de}
        ate={sp.ate}
      />
      <Select name="preco" defaultValue={sp.preco ?? ""} aria-label="Preço">
        <option value="">Qualquer preço</option>
        {PRICE_OPTIONS.map(([k, l]) => (
          <option key={k} value={k}>
            {l}
          </option>
        ))}
      </Select>
      <Select name="ordem" defaultValue={pick(sp.ordem, SORT_OPTIONS) ?? (sp.q ? "relevancia" : "data")} aria-label="Ordenar por">
        {SORT_OPTIONS.filter(([k]) => k !== "relevancia" || sp.q).map(([k, l]) => (
          <option key={k} value={k}>
            {l}
          </option>
        ))}
      </Select>
      <button className={buttonVariants({ variant: "secondary" })}>
        <SlidersHorizontal aria-hidden /> Filtrar
      </button>
    </FiltersForm>
  );
}

async function Results({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  await connection();
  const page = Math.max(1, Number(sp.pagina) || 1);
  const plan = await planSearch(db, sp.q, sp.cidade || undefined);
  // Período livre válido tem prioridade sobre o atalho de data.
  const period = customDateRange(sp.de, sp.ate) ?? undefined;
  const res = await searchEvents(db, {
    q: plan.text,
    matchCategoryId: plan.category?.id,
    // Homônimos sem UF (plan.candidates): nenhuma cidade é aplicada em silêncio.
    citySlug: plan.city?.slug ?? (plan.candidates.length ? undefined : sp.cidade || undefined),
    categorySlug: sp.categoria || undefined,
    date: period ? undefined : pick(sp.data, DATE_OPTIONS),
    dateRange: period,
    price: pick(sp.preco, PRICE_OPTIONS),
    sort: pick(sp.ordem, SORT_OPTIONS),
    page,
  });
  // Cada lista tem a sua página: "pagina" (vendidos aqui) e "externos" (outros sites).
  const qs = (key: "pagina" | "externos", p: number, hash = "") => {
    const params = new URLSearchParams(Object.entries(sp).filter(([k, v]) => k !== key && typeof v === "string" && v) as [string, string][]);
    if (p > 1) params.set(key, String(p));
    const s = params.toString();
    return `/eventos${s ? `?${s}` : ""}${hash}`;
  };
  // Eventos externos publicados com os mesmos filtros aplicáveis (cidade, texto, data, preço;
  // com categoria nenhum aparece, porque a fonte não informa), em páginas de 12.
  const ext = await pagePublicExternalEvents(
    db,
    {
      q: plan.text || undefined,
      cityId: plan.city?.id ?? (sp.cidade ? (await db.city.findUnique({ where: { slug: sp.cidade }, select: { id: true } }))?.id ?? "__nenhuma__" : undefined),
      categorySlug: sp.categoria || undefined,
      date: period ? undefined : pick(sp.data, DATE_OPTIONS),
      dateRange: period,
      price: pick(sp.preco, PRICE_OPTIONS),
    },
    Number(sp.externos) || 1,
  );
  const externals = ext.events;
  const found = res.total + ext.total;
  return (
    <>
      <SearchSummary plan={plan} sp={sp} />
      <p className="mb-4 text-sm text-muted-foreground" aria-live="polite">
        {found === 1 ? "1 evento encontrado" : `${found} eventos encontrados`}
      </p>
      {res.total === 0 && externals.length > 0 ? null : (
      <EventGrid
        events={res.events}
        emptyText={
          sp.q
            ? `Nenhum evento encontrado para “${sp.q}”. Confira a grafia, tente um termo mais curto ou remova filtros.`
            : "Nenhum evento com esses filtros. Tente ampliar a data ou trocar a cidade."
        }
      />
      )}
      {res.pageCount > 1 && (
        <nav className="mt-8 flex items-center justify-center gap-2" aria-label="Paginação">
          {page > 1 && (
            <Link className={buttonVariants({ variant: "outline", size: "sm" })} href={qs("pagina", page - 1)}>
              Anterior
            </Link>
          )}
          <span className="text-sm text-muted-foreground">
            Página {page} de {res.pageCount}
          </span>
          {page < res.pageCount && (
            <Link className={buttonVariants({ variant: "outline", size: "sm" })} href={qs("pagina", page + 1)}>
              Próxima
            </Link>
          )}
        </nav>
      )}
      <ExternalEventsSection
        events={externals}
        title={res.total ? "Também acontecendo (ingressos em outros sites)" : "Eventos com ingressos em outros sites"}
        footer={
          ext.pageCount > 1 && (
            <nav className="mt-8 flex items-center justify-center gap-2" aria-label="Paginação dos eventos em outros sites">
              {ext.page > 1 && (
                <Link className={buttonVariants({ variant: "outline", size: "sm" })} href={qs("externos", ext.page - 1, "#externos-titulo")}>
                  Anterior
                </Link>
              )}
              <span className="text-sm text-muted-foreground">
                Página {ext.page} de {ext.pageCount} · {ext.total} eventos
              </span>
              {ext.page < ext.pageCount && (
                <Link className={buttonVariants({ variant: "outline", size: "sm" })} href={qs("externos", ext.page + 1, "#externos-titulo")}>
                  Próxima
                </Link>
              )}
            </nav>
          )
        }
      />
    </>
  );
}

/** Como a frase foi entendida: termo, cidade (com opção de tirar) e homônimos para escolher. */
function SearchSummary({ plan, sp }: { plan: SearchPlan; sp: Search }) {
  if (!sp.q && !plan.city) return null;
  const href = (changes: Partial<Search>) => {
    const params = new URLSearchParams(Object.entries({ ...sp, ...changes, pagina: undefined }).filter(([, v]) => typeof v === "string" && v) as [string, string][]);
    const qs = params.toString();
    return qs ? `/eventos?${qs}` : "/eventos";
  };
  return (
    <div className="mb-4 rounded-xl bg-muted/60 px-4 py-3 text-sm" data-testid="search-summary">
      <p>
        {plan.text ? (
          <>
            Resultados para <strong>“{plan.text}”</strong>
          </>
        ) : (
          "Todos os eventos"
        )}
        {plan.category && <span className="text-muted-foreground"> (inclui a categoria {plan.category.name})</span>}
        {plan.city && (
          <>
            {" "}
            em <strong>{cityLabel(plan.city)}</strong>{" "}
            <Link href={href({ q: plan.text || undefined, cidade: undefined })} className="ml-1 font-semibold text-secondary underline">
              Buscar em todas as cidades
            </Link>
          </>
        )}
      </p>
      {plan.near && plan.city && <p className="mt-1 text-xs text-muted-foreground">Mostrando eventos na própria cidade; ainda não buscamos cidades vizinhas.</p>}
      {plan.candidates.length > 0 && (
        <p className="mt-2">
          Mais de uma cidade com esse nome. Escolha:{" "}
          {plan.candidates.map((c, i) => (
            <span key={c.id}>
              {i > 0 && " · "}
              <Link href={href({ cidade: c.slug })} className="font-semibold text-secondary underline">
                {cityLabel(c)}
              </Link>
            </span>
          ))}
        </p>
      )}
    </div>
  );
}
