import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache, Suspense } from "react";
import { connection } from "next/server";
import { Accessibility, BadgeCheck, CalendarDays, CalendarPlus, ChevronRight, Clock, Map as MapIcon, MapPin, Navigation, Share2, ShieldAlert, ShieldCheck, QrCode, Users, Zap, CreditCard } from "lucide-react";
import { Badge, Card, Skeleton } from "@/components/ui/primitives";
import { buttonVariants } from "@/components/ui/button";
import { EventCover } from "@/components/site/event-cover";

// Capa na largura do artigo (max-w-7xl menos o respiro lateral): srcset no tamanho da tela.
const COVER_SIZES = "(min-width: 1280px) 1232px, 100vw";
import { cookies } from "next/headers";
import { TransferRules } from "@/features/transfers/transfer-controls";
import { normalizeTransferPolicy } from "@/lib/transfer-policy";
import { TicketSelector } from "@/features/orders/ticket-selector";
import { UtmCapture } from "@/features/orders/utm-capture";
import { StickyBuyBar } from "@/features/orders/sticky-buy-bar";
import { ReportEventButton } from "@/features/event-reports/report-button";
import { ATTR_COOKIE, decodeAttribution } from "@/features/orders/attribution";
import { getPaymentAdapter } from "@/server/payments";
import { db } from "@/server/db";
import { getCurrentUser } from "@/server/auth/current";
import { AdTracking } from "@/features/tracking/ad-tracking";
import { getPublicEvent, relatedEvents, trackingLinkCouponCode } from "@/server/services/catalog";
import { EventGrid } from "@/components/site/event-card";
import { eventJsonLd, jsonLdHtml } from "@/lib/structured-data";
import { formatAddress } from "@/lib/br";
import { eventAddress, googleCalendarUrl, mapLinks } from "@/lib/event-links";
import { formatDateLong, formatTime, timezoneLabel } from "@/lib/datetime";
import { formatReleaseAt } from "@/features/half-price/quota";
import { AVAILABILITY } from "@/lib/labels";
import { whatsappShareUrl } from "@/lib/utils";
import { formatBRL } from "@/lib/money";
import { BRAND } from "@/lib/brand";

/**
 * Uma leitura do evento por requisição, compartilhada pelos metadados e pelo conteúdo (B2
 * da auditoria de desempenho: antes eram duas consultas). A imagem de compartilhamento
 * (opengraph-image) é outra requisição, feita só por quem gera a prévia do link.
 */
const loadEvent = cache((slug: string) => getPublicEvent(db, slug));

export async function generateMetadata({ params }: PageProps<"/eventos/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  await connection();
  // Mesmo critério da página: evento suspenso também sai dos metadados.
  const e = (await loadEvent(slug))?.event;
  if (!e) return { title: "Evento não encontrado" };
  const where = e.city ? ` em ${e.city.name} – ${e.city.state}` : "";
  return {
    title: `${e.title}${where}`,
    description: e.summary ?? `Ingressos para ${e.title}${where}.`,
    alternates: { canonical: `/eventos/${slug}` },
    // A imagem vem de ./opengraph-image (gerada com título, data, local e preço; a capa ao fundo).
    openGraph: { title: e.title, description: e.summary ?? undefined },
    twitter: { card: "summary_large_image" },
    // Evento privado: abre pelo link, mas não entra em buscadores.
    ...(e.isUnlisted ? { robots: { index: false, follow: false } } : {}),
  };
}

export default function EventPage({ params }: PageProps<"/eventos/[slug]">) {
  return (
    <Suspense fallback={<EventSkeleton />}>
      <EventContent params={params} />
    </Suspense>
  );
}

function EventSkeleton() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      <Skeleton className="aspect-[21/9] w-full rounded-3xl" />
      <Skeleton className="mt-6 h-10 w-2/3" />
    </div>
  );
}

async function EventContent({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  await connection();
  const data = await loadEvent(slug);
  if (!data) notFound();
  const { event, organizer, prices, buyerPaysFee, ended, availability, halfPrice, fixedFee } = data;
  // Igual a retainedFixedFeeCents: só retém com provedor que permite (hoje, o simulado).
  const retainedFixed = !fixedFee.refundable && fixedFee.cents > 0 && getPaymentAdapter().isSimulated ? fixedFee.cents : 0;
  const user = await getCurrentUser();
  // Cupom pré-aplicado pelo link rastreado desta visita (cookie eb_attr), se for deste evento.
  const attribution = decodeAttribution((await cookies()).get(ATTR_COOKIE)?.value);
  const linkCoupon = attribution?.trackingLinkId ? await trackingLinkCouponCode(db, attribution.trackingLinkId, event.id) : null;
  const now = new Date();
  const city = event.venue?.city ?? event.city;
  const tz = event.timezone;
  const base = process.env.APP_URL ?? "http://localhost:3000";
  const url = `${base}/eventos/${event.slug}`;
  const av = AVAILABILITY[availability];
  const halfReleaseLabel = formatReleaseAt(halfPrice.releaseAt, tz);
  const hasHalfType = event.ticketTypes.some((t) => t.kind === "HALF_PRICE");
  // Menor total por ingresso à venda (com a taxa do comprador): só para o atalho "Ver ingressos".
  const onSaleTotals = event.ticketTypes.filter((t) => t.available).map((t) => prices[t.id].totalCents);
  const minTotal = onSaleTotals.length ? Math.min(...onSaleTotals) : null;
  const payMethods = getPaymentAdapter().supportedMethods;
  // Aviso no card de ingressos quando nada está à venda agora (o seletor mostra o detalhe por tipo).
  const saleNotice =
    availability === "SOLD_OUT"
      ? { title: "Ingressos esgotados", text: "Todos os ingressos à venda foram vendidos." }
      : availability === "NOT_STARTED"
        ? { title: "Vendas em breve", text: `As vendas começam em ${formatDateLong(event.salesStartAt, tz)}, às ${formatTime(event.salesStartAt, tz)}.` }
        : availability === "CLOSED"
          ? { title: "Vendas encerradas", text: "As vendas deste evento terminaram." }
          : null;
  const place = eventAddress(event);
  const maps = place?.mappable ? mapLinks(place.address) : null;
  const googleCalendar = googleCalendarUrl({
    id: event.id,
    title: event.title,
    description: event.summary,
    location: event.locationType === "ONLINE" ? "Evento online" : (place?.full ?? null),
    url,
    startsAt: event.startsAt,
    endsAt: event.endsAt,
  });

  const tickets = event.ticketTypes.map((t) => ({
    id: t.id,
    name: t.name,
    description: t.description,
    sector: t.sector,
    kind: t.kind,
    priceCents: t.priceCents,
    serviceFeeCents: prices[t.id].serviceFeeCents,
    minPerOrder: t.minPerOrder,
    maxPerOrder: t.maxPerOrder,
    // Disponível e motivo vêm do servidor (mesma regra que createOrder aceita).
    available: t.available,
    unavailableReason: t.unavailableReason,
    onSale: now >= event.salesStartAt && now < event.salesEndAt && (!t.salesStartAt || now >= t.salesStartAt) && (!t.salesEndAt || now < t.salesEndAt),
    requiresAttendeeInfo: t.requiresAttendeeInfo,
    seated: t.seated,
  }));

  // Preço total por ingresso (com a taxa do comprador), o mesmo exibido e cobrado.
  // Evento privado (fora dos buscadores): sem dados estruturados.
  const totals = Object.fromEntries(event.ticketTypes.map((t) => [t.id, prices[t.id].totalCents]));
  const jsonLd = event.isUnlisted ? null : eventJsonLd(event, totals, { ended, base });

  // Trilha: Início › cidade › categoria na cidade (ou na busca, para eventos online).
  const trail = [
    { name: "Início", href: "/" },
    ...(city ? [{ name: city.name, href: `/cidades/${city.slug}` }] : []),
    { name: event.category.name, href: city ? `/cidades/${city.slug}/${event.category.slug}` : `/eventos?categoria=${event.category.slug}` },
  ];
  const breadcrumbLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [...trail, { name: event.title, href: `/eventos/${event.slug}` }].map((t, i) => ({ "@type": "ListItem", position: i + 1, name: t.name, item: `${base}${t.href}` })),
  };

  return (
    <>
    <article className="mx-auto max-w-7xl px-4 pb-10 pt-6 sm:px-6">
      {jsonLd && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdHtml(jsonLd) }} />}
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdHtml(breadcrumbLd) }} />
      <nav aria-label="Trilha de navegação" className="mb-4">
        <ol className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
          {trail.map((t) => (
            <li key={t.href} className="flex items-center gap-1">
              <Link href={t.href} className="rounded hover:text-foreground hover:underline">
                {t.name}
              </Link>
              <ChevronRight className="size-3.5" aria-hidden />
            </li>
          ))}
          <li aria-current="page" className="max-w-[16rem] truncate font-medium text-foreground sm:max-w-md">
            {event.title}
          </li>
        </ol>
      </nav>
      <div className="relative aspect-[16/9] overflow-hidden rounded-3xl bg-cover-wait sm:aspect-[21/9]">
        <EventCover src={event.coverImageUrl} alt={`Imagem do evento ${event.title}`} priority sizes={COVER_SIZES} />
        <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-transparent" />
        <div className="absolute bottom-0 p-5 text-white sm:p-8">
          <div className="mb-3 flex flex-wrap gap-2">
            {/* Venda feita aqui (não é evento externo): o mesmo selo dos cards. */}
            <Badge className="gap-1 bg-lime text-night">
              <BadgeCheck className="size-3.5" aria-hidden /> Venda oficial
            </Badge>
            <Badge className="bg-white/15 text-white backdrop-blur">{event.category.name}</Badge>
            {event.ageRestriction > 0 ? <Badge variant="accent">{event.ageRestriction}+</Badge> : <Badge className="bg-white/15 text-white">Livre</Badge>}
            {ended ? (
              <Badge className="bg-zinc-900/80 text-white" data-testid="event-ended">
                Evento encerrado
              </Badge>
            ) : (
              availability !== "AVAILABLE" && <Badge variant={av.tone === "danger" ? "danger" : "warning"}>{av.label}</Badge>
            )}
          </div>
          <h1 className="max-w-4xl font-display text-3xl font-extrabold leading-tight tracking-tight sm:text-5xl">{event.title}</h1>
        </div>
      </div>

      {/* Celular: os ingressos ficam no fim da página; a barra fixa leva direto a eles. */}
      {!ended && (
        <StickyBuyBar
          caption={minTotal === null ? "Ingressos" : minTotal === 0 ? "Entrada" : "A partir de"}
          price={minTotal === null ? "Ver disponibilidade" : minTotal === 0 ? "Gratuita" : formatBRL(minTotal)}
        />
      )}

      <div className="mt-8 grid gap-10 lg:grid-cols-[1fr_400px]">
        <div className="min-w-0 space-y-8">
          {/* Um cartão só, dividido em quatro: menos caixas empilhadas no celular. */}
          <div className="grid gap-px overflow-hidden rounded-3xl border border-border bg-border shadow-card sm:grid-cols-2">
            <Info icon={CalendarDays} title={formatDateLong(event.startsAt, tz)}>
              {formatTime(event.startsAt, tz)} às {formatTime(event.endsAt, tz)} ({timezoneLabel(event.startsAt, tz)}, horário local)
            </Info>
            <Info icon={MapPin} title={event.locationType === "ONLINE" ? "Evento online" : (event.venue?.name ?? "Local a definir")}>
              {event.locationType === "ONLINE"
                ? "O link de acesso é enviado aos compradores."
                : event.venue?.isFictional
                  ? `${city?.name} – ${city?.state} · Local fictício (evento de demonstração)`
                  : city
                    ? formatAddress({ addressLine: event.venue?.addressLine, district: event.venue?.district, city: city.name, state: city.state, postalCode: event.venue?.postalCode })
                    : null}
              {maps && (
                <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1" data-testid="map-links">
                  <a href={maps.googleMaps} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-secondary hover:underline">
                    <MapPin className="size-3.5" aria-hidden /> Abrir no Google Maps
                  </a>
                  <a href={maps.waze} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-secondary hover:underline">
                    <Navigation className="size-3.5" aria-hidden /> Ir com o Waze
                  </a>
                </span>
              )}
            </Info>
            <Info icon={Users} title={`Organizado por ${event.organization.name}`}>
              {organizer ? (
                <span className="block" data-testid="organizer-identification">
                  {organizer.legalType === "COMPANY" ? "Razão social" : "Responsável"}: {organizer.legalName}
                  {organizer.cnpjLast4 && <> · CNPJ terminado em {organizer.cnpjLast4}</>}
                </span>
              ) : (
                <span className="block">Identificação do responsável em verificação.</span>
              )}
              <Link href={`/organizadores/${event.organization.slug}`} className="text-secondary hover:underline">
                Ver perfil do organizador
              </Link>
            </Info>
            <Info icon={Clock} title="Vendas">
              {now < event.salesStartAt ? `Começam em ${formatDateLong(event.salesStartAt, tz)}` : `Até ${formatDateLong(event.salesEndAt, tz)}, ${formatTime(event.salesEndAt, tz)}`}
            </Info>
          </div>

          <section>
            <h2 className="mb-3 font-display text-xl font-bold">Sobre o evento</h2>
            <div className="space-y-3 whitespace-pre-line text-[15px] leading-relaxed text-foreground/90">{event.description}</div>
          </section>

          {event.images.length > 0 && (
            <section aria-labelledby="event-gallery-title">
              <h2 id="event-gallery-title" className="mb-3 font-display text-xl font-bold">
                Fotos
              </h2>
              <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {event.images.map((img) => (
                  <li key={img.id}>
                    <a href={img.url} target="_blank" rel="noopener" className="block aspect-[4/3] overflow-hidden rounded-2xl bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={img.url} alt={img.alt} loading="lazy" decoding="async" className="h-full w-full object-cover transition duration-300 hover:scale-105 motion-reduce:hover:scale-100" />
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {event.mapImageUrl && (
            <section aria-labelledby="event-map-title">
              <h2 id="event-map-title" className="mb-3 flex items-center gap-2 font-display text-xl font-bold">
                <MapIcon className="size-5 text-secondary" aria-hidden /> Mapa do evento
              </h2>
              <a href={event.mapImageUrl} target="_blank" rel="noopener" className="block overflow-hidden rounded-2xl border border-border bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" data-testid="event-map">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={event.mapImageUrl} alt={`Mapa do evento ${event.title}: setores e acessos`} loading="lazy" decoding="async" className="h-auto w-full" />
              </a>
              <p className="mt-1 text-xs text-muted-foreground">Toque na imagem para ampliar.</p>
            </section>
          )}

          {(event.accessibilityInfo || event.venue?.accessibilityInfo) && (
            <section>
              <h2 className="mb-3 flex items-center gap-2 font-display text-xl font-bold">
                <Accessibility className="size-5 text-secondary" aria-hidden /> Acessibilidade
              </h2>
              <p className="text-[15px] text-foreground/90">{event.accessibilityInfo ?? event.venue?.accessibilityInfo}</p>
            </section>
          )}

          <section aria-labelledby="event-transfer-title">
            <h2 id="event-transfer-title" className="mb-3 font-display text-xl font-bold">Transferência de ingresso</h2>
            <TransferRules policy={normalizeTransferPolicy(event)} startsAt={event.startsAt.toISOString()} timezone={tz} />
          </section>

          <section>
            <h2 className="mb-3 flex items-center gap-2 font-display text-xl font-bold">
              <ShieldAlert className="size-5 text-secondary" aria-hidden /> Política de reembolso
            </h2>
            <p className="text-[15px] text-foreground/90" data-testid="refund-deadlines">
              Reembolso integral a pedido do comprador até <strong>{event.refundWindowDays} {event.refundWindowDays === 1 ? "dia" : "dias"}</strong> após a compra e até{" "}
              <strong>
                {event.refundMinHoursBeforeEvent} {event.refundMinHoursBeforeEvent === 1 ? "hora" : "horas"}
              </strong>{" "}
              antes do início, se nenhum ingresso do pedido tiver sido usado.
            </p>
            <p className="mt-2 text-[15px] text-foreground/90">{event.refundPolicy}</p>
            {retainedFixed > 0 && (
              <p className="mt-2 text-sm text-muted-foreground" data-testid="fixed-fee-policy">
                A parte fixa da taxa ({formatBRL(retainedFixed)} por ingresso; metade na meia-entrada) é devolvida em até 7 dias da compra e na alteração ou no cancelamento do evento. Depois disso, num reembolso pedido pelo comprador, ela não é devolvida.
              </p>
            )}
            {hasHalfType && (
              <div className="mt-2 space-y-1 text-sm text-muted-foreground" data-testid="half-price-info">
                <p>Meia-entrada disponível conforme a legislação aplicável, mediante comprovação do direito na entrada.</p>
                {halfPrice.status !== "NOT_APPLICABLE" && (
                  <p>
                    {halfPrice.reserveActive
                      ? `Pela Lei 12.933/2013, 40% dos ingressos à venda ficam reservados para meia-entrada até ${halfPrice.deadlineHours} horas antes do início (${halfReleaseLabel}). Até lá, as inteiras só são vendidas enquanto sobrarem ingressos fora dessa reserva.`
                      : `Pela Lei 12.933/2013, 40% dos ingressos à venda ficam reservados para meia-entrada até ${halfPrice.deadlineHours} horas antes do início. Esse prazo terminou em ${halfReleaseLabel}; a disponibilidade abaixo é conferida novamente ao reservar.`}
                  </p>
                )}
              </div>
            )}
          </section>

          <div className="flex flex-wrap gap-3">
            <a href={whatsappShareUrl(`Bora? ${event.title}`, url)} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "outline" })}>
              <Share2 aria-hidden /> Compartilhar no WhatsApp
            </a>
            {!ended && (
              <>
                {/* .ics: Apple, Outlook e a maioria dos apps de agenda; Google Agenda abre direto. */}
                <a href={`/eventos/${event.slug}/agenda`} download className={buttonVariants({ variant: "outline" })} data-testid="calendar-ics">
                  <CalendarPlus aria-hidden /> Adicionar à agenda
                </a>
                <a href={googleCalendar} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "outline" })}>
                  <CalendarDays aria-hidden /> Google Agenda
                </a>
              </>
            )}
          </div>

          <div className="border-t border-border pt-4">
            <ReportEventButton eventId={event.id} loggedIn={!!user} loginHref={`/entrar?next=${encodeURIComponent(`/eventos/${event.slug}`)}`} />
          </div>
        </div>

        <aside id="ingressos" className="scroll-mt-20 lg:sticky lg:top-24 lg:self-start">
          <Card className="overflow-hidden p-0">
            <div className="flex items-center justify-between bg-night px-5 py-3 text-white">
              <h2 className="font-display text-lg font-bold">Ingressos</h2>
              {!ended && av && <span className="text-xs font-semibold text-lime">{av.label}</span>}
            </div>
            {/* Picote do ingresso. */}
            <div className="h-0 border-t-2 border-dashed border-border" aria-hidden />
            <div className="p-5">
            {ended ? (
              <div role="status" className="rounded-xl bg-muted p-4 text-sm">
                <p className="font-semibold">Evento encerrado</p>
                <p className="mt-1 text-muted-foreground">
                  Este evento terminou em {formatDateLong(event.endsAt, tz)}, às {formatTime(event.endsAt, tz)}. As vendas estão encerradas; quem comprou continua com os ingressos em{" "}
                  <Link href="/meus-ingressos" className="text-secondary hover:underline">
                    Meus ingressos
                  </Link>
                  .
                </p>
              </div>
            ) : (
            <>
            {saleNotice && (
              <div role="status" className="mb-4 rounded-xl border border-border bg-muted p-4 text-sm" data-testid="sale-status">
                <p className="font-semibold">{saleNotice.title}</p>
                <p className="mt-1 text-muted-foreground">{saleNotice.text}</p>
              </div>
            )}
            <TicketSelector
              eventId={event.id}
              eventSlug={event.slug}
              tickets={tickets}
              buyerPaysFee={buyerPaysFee}
              user={user ? { name: user.name, email: user.email } : null}
              halfReleaseLabel={halfReleaseLabel}
              initialCouponCode={linkCoupon}
              paymentsAvailable={getPaymentAdapter().supportedMethods.length > 0}
            />
            </>
            )}
            <UtmCapture />
            {!ended && <AdTracking ids={{ metaPixelId: event.metaPixelId, ga4MeasurementId: event.ga4MeasurementId, googleAdsTag: event.googleAdsTag }} stage={{ kind: "view", eventId: event.id, valueCents: minTotal }} organizationId={event.organizationId} />}
            </div>
            {!ended && (
              // Só o que vale de fato: as formas de pagamento ativas e o QR que este evento aceita.
              <ul className="grid gap-2 border-t border-dashed border-border bg-muted/50 px-5 py-4 text-xs text-muted-foreground" data-testid="trust-badges">
                <li className="flex items-center gap-2">
                  <ShieldCheck className="size-4 shrink-0 text-success" aria-hidden /> Venda oficial pela {BRAND.name}, com pagamento seguro
                </li>
                {payMethods.length > 0 && (
                  <li className="flex items-center gap-2">
                    {payMethods.includes("PIX") ? <Zap className="size-4 shrink-0 text-secondary" aria-hidden /> : <CreditCard className="size-4 shrink-0 text-secondary" aria-hidden />}
                    {payMethods.map((m) => (m === "PIX" ? "PIX na hora" : "cartão de crédito")).join(" ou ").replace(/^./, (c) => c.toUpperCase())}
                  </li>
                )}
                <li className="flex items-center gap-2">
                  <QrCode className="size-4 shrink-0 text-secondary" aria-hidden />
                  {event.qrMode === "STATIC" ? "Entrada com o ingresso no celular ou o PDF impresso" : "QR Code dinâmico na entrada: print não passa"}
                </li>
              </ul>
            )}
          </Card>
        </aside>
      </div>
    </article>
    {/* Relacionados: carrega depois do evento, sem segurar a página. */}
    <Suspense fallback={null}>
      <RelatedSection event={{ id: event.id, categoryId: event.categoryId, cityId: event.venue?.cityId ?? event.cityId }} />
    </Suspense>
    </>
  );
}

function Info({ icon: Icon, title, children }: { icon: typeof MapPin; title: string; children?: React.ReactNode }) {
  return (
    <div className="flex gap-3 bg-card p-4">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-secondary/10 text-secondary">
        <Icon className="size-5" aria-hidden />
      </span>
      <div className="min-w-0">
        <p className="font-semibold first-letter:uppercase">{title}</p>
        {children && <div className="text-sm text-muted-foreground">{children}</div>}
      </div>
    </div>
  );
}

/** Outros eventos da mesma categoria e/ou cidade (só aparece quando há algum). */
async function RelatedSection({ event }: { event: { id: string; categoryId: string; cityId: string | null } }) {
  const events = await relatedEvents(db, event);
  if (!events.length) return null;
  return (
    <section aria-labelledby="relacionados-titulo" className="mx-auto max-w-7xl px-4 pb-12 sm:px-6">
      <h2 id="relacionados-titulo" className="mb-5 font-display text-2xl font-extrabold">
        Você também pode gostar
      </h2>
      <EventGrid events={events} emptyText="" />
    </section>
  );
}
