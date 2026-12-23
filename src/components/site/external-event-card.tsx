import Link from "next/link";
import { CalendarDays, ExternalLink, MapPin } from "lucide-react";
import { eventCardDate, formatDateLong, formatEventDateTime } from "@/lib/datetime";
import { formatBRL } from "@/lib/money";
import { cn } from "@/lib/utils";
import { CARD_GRID } from "./event-card";
import { EventCover } from "./event-cover";

export interface ExternalEventCardData {
  slug: string;
  title: string;
  startsAt: Date;
  hasTime: boolean;
  timezone: string;
  venueName: string | null;
  cityName: string | null;
  state: string | null;
  priceStatus: "UNKNOWN" | "FREE" | "PAID";
  minPriceCents: number | null;
  /** Capa já copiada para o armazenamento da plataforma. */
  coverImageUrl?: string | null;
  source: { name: string };
}

/**
 * Card de evento vendido em outra plataforma. Da família do card nativo; a
 * fonte aparece uma vez só, no rodapé. `outbound`: nos destaques, o card leva direto ao link
 * externo do evento (pela saída /ir, que conta o clique e só vai à URL original).
 */
export function ExternalEventCard({ event, className, outbound, priority, imageSizes }: { event: ExternalEventCardData; className?: string; outbound?: boolean; priority?: boolean; imageSizes?: string }) {
  const place = [event.venueName, event.cityName && `${event.cityName}${event.state ? ` – ${event.state}` : ""}`].filter(Boolean).join(" · ");
  // Sem preço informado pela fonte o card não diz nada (o botão já leva ao site oficial).
  const price = event.priceStatus === "FREE" ? "Gratuito" : event.priceStatus === "PAID" && event.minPriceCents ? `A partir de ${formatBRL(event.minPriceCents)}` : null;
  const cardClass = cn(
    "group @container relative flex flex-col overflow-hidden rounded-2xl border border-border bg-card shadow-card transition duration-300 hover:-translate-y-1 hover:shadow-lift focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 motion-reduce:hover:translate-y-0",
    className,
  );
  const body = (
    <>
      {/* Cartaz inteiro e sem nada por cima: a arte costuma trazer o nome e a data. */}
      <div className={cn("relative aspect-square overflow-hidden", event.coverImageUrl ? "bg-cover-wait" : "bg-hero")}>
        {event.coverImageUrl ? (
          <EventCover src={event.coverImageUrl} alt="" priority={priority} sizes={imageSizes} fit="poster" className="transition duration-500 group-hover:scale-[1.03] motion-reduce:group-hover:scale-100" />
        ) : (
          <>
            <div className="bg-dots pointer-events-none absolute inset-0" aria-hidden />
            <CalendarDays className="absolute left-1/2 top-1/2 size-12 -translate-x-1/2 -translate-y-1/2 text-lime" aria-hidden />
          </>
        )}
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-3 @[14rem]:p-4">
        <p className="text-xs font-bold uppercase tracking-wide text-secondary">
          <time dateTime={event.hasTime ? event.startsAt.toISOString() : event.startsAt.toISOString().slice(0, 10)}>
            <span aria-hidden>{eventCardDate(event.startsAt, event.timezone, event.hasTime)}</span>
            <span className="sr-only">{event.hasTime ? formatEventDateTime(event.startsAt, event.timezone) : `${formatDateLong(event.startsAt, event.timezone)}, horário não informado`}</span>
          </time>
        </p>
        <h3 className="line-clamp-2 text-[15px] font-extrabold @[14rem]:text-[17px] leading-snug tracking-tight">{event.title}</h3>
        <p className="flex items-start gap-1.5 text-sm text-muted-foreground">
          <MapPin className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span className="line-clamp-2">{place || "Local no site oficial"}</span>
        </p>
        <div className={cn("mt-auto flex flex-wrap items-end gap-x-2 gap-y-1 border-t border-dashed border-border pt-3", price && "justify-between")}>
          {price && <span className="text-sm font-bold">{price}</span>}
          <span className="inline-flex min-w-0 items-center gap-1 text-xs font-bold text-secondary">
            {/* Diz que a venda é em outro site; o ícone só quando o clique sai daqui. */}
            {outbound ? `Ver na ${event.source.name}` : `Ingressos na ${event.source.name}`}
            {outbound && <ExternalLink className="size-3 shrink-0" aria-hidden />}
          </span>
        </div>
      </div>
    </>
  );
  if (outbound) {
    // <a> (não Link): sem pré-carregamento; cada clique real conta uma saída.
    return (
      <a href={`/eventos-externos/${event.slug}/ir`} target="_blank" rel="nofollow noopener" className={cardClass} aria-label={`${event.title} — evento externo, abre a ${event.source.name} em nova aba`}>
        {body}
      </a>
    );
  }
  return (
    <Link href={`/eventos-externos/${event.slug}`} className={cardClass}>
      {body}
    </Link>
  );
}

/** Seção de eventos externos: só aparece com eventos; nunca mistura com os vendidos aqui. */
export function ExternalEventsSection({
  events,
  title = "Também acontecendo (ingressos em outros sites)",
  footer,
}: {
  events: ExternalEventCardData[];
  title?: string;
  footer?: React.ReactNode;
}) {
  if (!events.length) return null;
  return (
    <section aria-labelledby="externos-titulo" className="mt-12">
      <h2 id="externos-titulo" className="scroll-mt-24 font-display text-xl font-extrabold sm:text-2xl">
        {title}
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">Eventos vendidos em outras plataformas. A compra é feita no site oficial de cada um.</p>
      <div className={cn("mt-5", CARD_GRID)}>
        {events.map((e) => (
          <ExternalEventCard key={e.slug} event={e} />
        ))}
      </div>
      {footer}
    </section>
  );
}
