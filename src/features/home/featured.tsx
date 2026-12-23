// Destaques da home (carrossel): a lista é a mesma para a página e para a carga do resto
// (B3 da auditoria de desempenho). O HTML leva só os primeiros cards; os demais chegam
// depois, pelo navegador, sem pesar no carregamento da página.
import "server-only";
import { EventCard } from "@/components/site/event-card";
import { ExternalEventCard } from "@/components/site/external-event-card";
import { cachedFeaturedEvents, cachedFeaturedExternalEvents } from "@/server/services/public-cache";

/** Carrossel de destaques: até 99 eventos (nativos e externos), do mais próximo ao mais distante. */
export const FEATURED_MAX = 99;
/** Cards que vão no HTML da home (3 telas no desktop largo); o resto carrega depois. */
export const FEATURED_INITIAL = 12;

// Largura do card por breakpoint (1 / 2 / 3 / 4 por tela), para o srcset da capa.
const CAROUSEL_IMAGE_SIZES = "(min-width: 1280px) 300px, (min-width: 1024px) 33vw, (min-width: 768px) 50vw, 70vw";

/** Mesmos critérios de antes: destaque, publicado, de organização aprovada e não encerrado; externos publicados juntos, por data. */
export async function featuredList() {
  const [events, external] = await Promise.all([cachedFeaturedEvents(FEATURED_MAX), cachedFeaturedExternalEvents(FEATURED_MAX)]);
  return [...events.map((e) => ({ kind: "native" as const, at: e.startsAt.getTime(), e })), ...external.map((e) => ({ kind: "external" as const, at: e.startsAt.getTime(), e }))]
    .sort((a, b) => a.at - b.at)
    .slice(0, FEATURED_MAX);
}

export type FeaturedItem = Awaited<ReturnType<typeof featuredList>>[number];

/** Cards do carrossel; `offset` é a posição do primeiro (só os 4 primeiros carregam com prioridade). */
export function featuredSlides(items: FeaturedItem[], offset = 0) {
  return items.map((it, i) =>
    it.kind === "native" ? (
      <EventCard key={it.e.slug} event={it.e} priority={offset + i < 4} imageSizes={CAROUSEL_IMAGE_SIZES} className="h-full" />
    ) : (
      <ExternalEventCard key={`ext-${it.e.slug}`} event={it.e} outbound priority={offset + i < 4} imageSizes={CAROUSEL_IMAGE_SIZES} className="h-full" />
    ),
  );
}
