import Link from "next/link";
import { BadgeCheck, MapPin } from "lucide-react";
import { Badge } from "@/components/ui/primitives";
import { eventCardDate, formatEventDateTime } from "@/lib/datetime";
import { AVAILABILITY } from "@/lib/labels";
import { priceLabel, type PriceQuote } from "@/lib/price-display";
import { cn } from "@/lib/utils";
import { EventCover } from "./event-cover";

export interface EventCardData {
  slug: string;
  title: string;
  coverImageUrl: string | null;
  startsAt: Date;
  timezone: string;
  venueName: string | null;
  cityName: string | null;
  state: string | null;
  isOnline: boolean;
  categoryName: string;
  /** Menor total por ingresso, calculado no servidor (com a taxa do comprador). */
  minPrice: PriceQuote | null;
  availability: keyof typeof AVAILABILITY;
}

const PRICE_PREFIX = "A partir de ";

/**
 * Card de evento: a capa quadrada é a protagonista. No corpo, o que ajuda a decidir:
 * quando, título, onde e quanto. O conteúdo se ajusta à largura do card (@container):
 * nas grades de 2 colunas do celular ele fica mais compacto.
 * `imageSizes` liga a capa responsiva (next/image) com essa largura por breakpoint.
 */
export function EventCard({ event, className, priority, imageSizes }: { event: EventCardData; className?: string; priority?: boolean; imageSizes?: string }) {
  const av = AVAILABILITY[event.availability];
  const price = priceLabel(event.minPrice);
  const place = event.isOnline ? "Online" : [event.venueName, event.cityName && `${event.cityName} – ${event.state}`].filter(Boolean).join(" · ");
  const unavailable = event.availability === "SOLD_OUT" || event.availability === "CLOSED";
  return (
    <Link
      href={`/eventos/${event.slug}`}
      className={cn(
        "group @container relative flex flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-card transition duration-300 hover:-translate-y-1 hover:shadow-lift focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:hover:translate-y-0",
        className,
      )}
    >
      {/* Capa quadrada e limpa: a arte inteira (sem corte), sem data nem selo por cima. */}
      <div className="relative aspect-square overflow-hidden bg-cover-wait">
        <EventCover
          src={event.coverImageUrl}
          alt=""
          priority={priority}
          sizes={imageSizes}
          fit="poster"
          className={cn("transition duration-500 group-hover:scale-[1.03] motion-reduce:group-hover:scale-100", unavailable && "opacity-70 grayscale-[35%]")}
        />
        {/* Só o que muda a decisão fica sobre a capa: últimos ingressos, esgotado, encerrado. */}
        {event.availability !== "AVAILABLE" && (
          <Badge variant={av.tone === "danger" ? "danger" : av.tone === "warning" ? "warning" : "default"} className="absolute right-2 top-2 shadow">
            {av.label}
          </Badge>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-3 @[14rem]:p-4">
        <p className="text-xs font-bold uppercase tracking-wide text-secondary">
          <time dateTime={event.startsAt.toISOString()}>
            <span aria-hidden>{eventCardDate(event.startsAt, event.timezone)}</span>
            <span className="sr-only">{formatEventDateTime(event.startsAt, event.timezone)}</span>
          </time>
        </p>
        <h3 className="line-clamp-2 text-[15px] font-extrabold @[14rem]:text-[17px] leading-snug tracking-tight">{event.title}</h3>
        <p className="flex items-start gap-1.5 text-sm text-muted-foreground">
          <MapPin className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span className="line-clamp-2">{place || "Local a definir"}</span>
        </p>
        {/* Selo de venda oficial: separa os eventos vendidos aqui dos externos nas mesmas listas. */}
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground" data-testid="card-official">
          <BadgeCheck className="mt-px size-3.5 shrink-0 text-success" aria-hidden />
          <span>
            <span className="font-semibold text-foreground">Venda oficial</span>
            <span className="hidden @[12rem]:inline"> · {event.categoryName}</span>
          </span>
        </p>
        <div className="mt-auto flex items-end justify-between gap-2 border-t border-dashed border-border pt-3">
          <span className="text-sm" data-testid="card-price">
            {price.label.startsWith(PRICE_PREFIX) ? (
              <>
                <span className="text-xs text-muted-foreground">{PRICE_PREFIX}</span>
                <span className="text-base font-extrabold tabular-nums">{price.label.slice(PRICE_PREFIX.length)}</span>
              </>
            ) : (
              <span className="text-base font-extrabold">{price.label}</span>
            )}
            {price.detail && <span className="block text-xs font-normal text-muted-foreground"> {price.detail}</span>}
          </span>
          {event.availability === "AVAILABLE" && (
            <span className="hidden shrink-0 rounded-full bg-accent px-2.5 py-1 text-xs font-bold text-accent-foreground @[14rem]:inline-flex">Comprar ingresso</span>
          )}
        </div>
      </div>
    </Link>
  );
}

/** Grade padrão de cards: 2 colunas no celular, até 4 no computador. */
export const CARD_GRID = "grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-3 xl:grid-cols-4";

/**
 * Vitrines da home: no celular, uma fileira que desliza para o lado (o card seguinte
 * aparece pela metade, indicando que há mais); a partir de 640px, a grade de sempre.
 */
export const CARD_RAIL =
  "max-sm:scrollbar-none max-sm:-mx-4 max-sm:flex max-sm:snap-x max-sm:snap-mandatory max-sm:gap-3 max-sm:overflow-x-auto max-sm:scroll-px-4 max-sm:px-4 max-sm:pb-2 max-sm:*:w-[62%] max-sm:*:shrink-0 max-sm:*:snap-start sm:grid sm:grid-cols-2 sm:gap-5 lg:grid-cols-3 xl:grid-cols-4";

/** `rail`: vitrine da home (fileira deslizante no celular). */
export function EventGrid({ events, emptyText = "Nenhum evento por aqui ainda.", rail }: { events: EventCardData[]; emptyText?: string; rail?: boolean }) {
  if (!events.length) {
    return (
      <div className="rounded-2xl border border-dashed border-input/50 bg-card/60 p-10 text-center">
        <p className="font-display text-lg font-bold">Nenhum evento por aqui</p>
        <p className="mt-1 text-sm text-muted-foreground">{emptyText}</p>
      </div>
    );
  }
  return (
    <div className={rail ? CARD_RAIL : CARD_GRID}>
      {events.map((e, i) => (
        <EventCard key={e.slug} event={e} priority={i < 4} />
      ))}
    </div>
  );
}

export function EventGridSkeleton({ count = 4, rail }: { count?: number; rail?: boolean }) {
  return (
    <div className={rail ? CARD_RAIL : CARD_GRID} aria-busy="true" aria-label="Carregando eventos">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="overflow-hidden rounded-2xl border border-border bg-card">
          <div className="aspect-square animate-pulse bg-muted" />
          <div className="space-y-2 p-4">
            <div className="h-3 w-1/3 animate-pulse rounded bg-muted" />
            <div className="h-5 w-4/5 animate-pulse rounded bg-muted" />
            <div className="h-3 w-1/2 animate-pulse rounded bg-muted" />
          </div>
        </div>
      ))}
    </div>
  );
}
