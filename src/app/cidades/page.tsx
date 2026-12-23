import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { connection } from "next/server";
import { MapPin, Star } from "lucide-react";
import { Skeleton } from "@/components/ui/primitives";
import { BackButton } from "@/components/site/back-button";
import { db } from "@/server/db";
import { cityOverview } from "@/server/services/catalog";
import { UFS } from "@/lib/br";
import { mainCities } from "@/lib/main-cities";
import { DEFAULT_OG_IMAGE } from "@/lib/site";

const DESCRIPTION = "Cidades com eventos na TICKET24: escolha a sua e veja shows, festas, teatro e mais.";

export const metadata: Metadata = {
  title: "Cidades",
  description: DESCRIPTION,
  alternates: { canonical: "/cidades" },
  openGraph: { type: "website", title: "Cidades com eventos", description: DESCRIPTION, url: "/cidades", images: [DEFAULT_OG_IMAGE] },
};

export default function CitiesPage() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
      <BackButton className="-ml-2 mb-3" />
      <h1 className="font-display text-3xl font-extrabold tracking-tight sm:text-4xl">Cidades</h1>
      <p className="mt-2 text-muted-foreground">Escolha a cidade para ver o que está rolando por lá.</p>
      <Suspense fallback={<Skeleton className="mt-8 h-96" />}>
        <Overview />
      </Suspense>
    </div>
  );
}

const label = (n: number) => (n === 1 ? "1 evento" : `${n} eventos`);

async function Overview() {
  await connection();
  const cities = await cityOverview(db);
  if (!cities.length) return <p className="mt-8 text-muted-foreground">Ainda não há cidades com eventos publicados.</p>;
  const main = mainCities(cities);
  return (
    <>
      {main.length > 0 && (
        <section aria-labelledby="cidades-destaque" className="mt-6 sm:mt-8">
          <h2 id="cidades-destaque" className="mb-3 flex items-center gap-2 font-display text-xl font-bold">
            <Star className="size-5 text-secondary" aria-hidden /> Cidades em destaque
          </h2>
          <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {main.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/cidades/${c.slug}`}
                  className="bg-hero relative flex h-full min-h-28 flex-col justify-between gap-3 overflow-hidden rounded-2xl p-4 text-white shadow-card transition hover:-translate-y-0.5 hover:shadow-lift focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 motion-reduce:hover:translate-y-0"
                >
                  <span className="bg-dots pointer-events-none absolute inset-0" aria-hidden />
                  <span className="relative">
                    <span className="block font-display text-base font-extrabold leading-tight sm:text-lg">{c.name}</span>
                    <span className="block text-xs text-white/75">{c.state}</span>
                  </span>
                  <span className="relative text-sm font-bold text-lime">{label(c.events)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section aria-labelledby="cidades-todas" className="mt-8 sm:mt-10">
        <h2 id="cidades-todas" className="font-display text-xl font-bold">
          Todas as cidades
        </h2>
        <p className="mb-4 mt-1 text-sm text-muted-foreground">A contagem inclui os eventos com ingressos em outros sites.</p>
        <div className="space-y-6">
          {UFS.map((uf) => {
            const list = cities.filter((c) => c.state === uf.uf);
            if (!list.length) return null;
            return (
              <div key={uf.uf}>
                <h3 className="mb-1 border-b border-border pb-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                  {uf.name} ({uf.uf})
                </h3>
                <ul className="grid gap-x-6 sm:grid-cols-2 lg:grid-cols-3">
                  {list.map((c) => (
                    <li key={c.id}>
                      <Link href={`/cidades/${c.slug}`} className="flex min-h-10 items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-muted">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <MapPin className="size-3.5 shrink-0 text-secondary" aria-hidden /> {c.name}
                        </span>
                        <span className="shrink-0 text-xs text-muted-foreground">{label(c.events)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </section>
    </>
  );
}
