import type { Metadata } from "next";
import { redirect } from "next/navigation";
import Link from "next/link";
import { Suspense } from "react";
import QRCode from "qrcode";
import { CalendarDays, Lock, FlaskConical } from "lucide-react";
import { Alert, Card, Skeleton } from "@/components/ui/primitives";
import { CheckoutSteps } from "@/components/site/checkout-steps";
import { OrderSummary } from "@/components/site/order-summary";
import { CheckoutPanel } from "@/features/orders/checkout-panel";
import { db } from "@/server/db";
import { requireUser } from "@/server/auth/current";
import { getOrderForBuyer } from "@/server/services/orders";
import { PendingPoller } from "@/features/orders/order-actions";
import { AdTracking } from "@/features/tracking/ad-tracking";
import { checkoutStep } from "@/features/orders/status-view";
import { formatEventDateTime } from "@/lib/datetime";
import { getPaymentAdapter } from "@/server/payments";
import { checkoutMaxInstallments } from "@/server/payments/mercadopago";
import { pendingTermsKinds } from "@/server/services/terms";

export const metadata: Metadata = { title: "Pagamento", robots: { index: false } };

export default function CheckoutPage({ params }: PageProps<"/checkout/[orderId]">) {
  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <CheckoutSteps current="Pagamento" className="mb-5" />
      <h1 className="font-display text-3xl font-extrabold tracking-tight">Pagamento</h1>
      <Suspense fallback={<Skeleton className="mt-6 h-96" />}>
        <Checkout params={params} />
      </Suspense>
    </div>
  );
}

async function Checkout({ params }: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await params;
  const user = await requireUser(`/checkout/${orderId}`);
  const order = await getOrderForBuyer(db, user, orderId);
  if (order.status !== "PENDING_PAYMENT") redirect(`/pedido/${orderId}`);
  const draft = order.checkoutReviewRequired ? await db.checkoutDraft.findUnique({ where: { orderId: order.id }, select: { id: true, confirmedAt: true } }) : null;
  if (order.checkoutReviewRequired && (!order.checkoutReviewedAt || !draft?.confirmedAt)) redirect(draft ? `/checkout/revisao/${draft.id}` : `/eventos/${order.event.slug}`);
  const step = checkoutStep(order.payments);
  const termsPending = (await pendingTermsKinds(db, user.id)).length > 0;
  const confirmingPayment = order.payments.some((p) => p.status === "PENDING" && (!p.providerPaymentId && !p.checkoutUrl || (p.method === "PIX" && !p.checkoutUrl && !p.pixCopyPaste && !p.pixQrCodeBase64)));
  const pix = step === "pix" ? order.payments.find((p) => p.status === "PENDING" && p.method === "PIX") : undefined;
  const pendingCheckoutUrl = step === "pix" || step === "redirect" ? order.payments.find((p) => p.status === "PENDING")?.checkoutUrl ?? null : null;
  const cardAvailable = getPaymentAdapter().supportedMethods.includes("CREDIT_CARD");
  // Para PIX real o provedor envia o QR; no simulado geramos o QR do texto "SIMULADO".
  const qrDataUrl = pix?.pixQrCodeBase64
    ? `data:image/png;base64,${pix.pixQrCodeBase64}`
    : pix?.pixCopyPaste
      ? await QRCode.toDataURL(pix.pixCopyPaste, { margin: 1, width: 448 })
      : null;
  // Request-time snapshot keeps the countdown identical during server/client hydration.
  // eslint-disable-next-line react-hooks/purity -- The async Server Component has already read authenticated uncached data.
  const initialNow = Date.now();
  return (
    <div className="mt-6 grid gap-8 lg:grid-cols-[1fr_360px]">
      {order.status === "PENDING_PAYMENT" && <AdTracking ids={{ metaPixelId: order.event.metaPixelId, ga4MeasurementId: order.event.ga4MeasurementId, googleAdsTag: order.event.googleAdsTag }} stage={{ kind: "checkout", eventId: order.eventId, valueCents: order.totalCents }} organizationId={order.organizationId} />}
      <div className="space-y-4">
        {draft && <Link className="inline-block text-sm font-semibold text-secondary underline" href={`/checkout/revisao/${draft.id}`}>Voltar à revisão da compra</Link>}
        {order.isSimulated && (
          <Alert variant="warning" className="flex gap-2">
            <FlaskConical className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              <strong>Pagamento simulado.</strong> Este pedido usa o provedor de testes. Não pague o código PIX exibido — ele não é real.
            </span>
          </Alert>
        )}
        {getPaymentAdapter().supportedMethods.length === 0 ? (
          <Alert variant="warning">O pagamento está temporariamente indisponível. Nenhuma nova cobrança será iniciada.</Alert>
        ) : confirmingPayment ? (
          <Alert variant="warning">
            Estamos confirmando seu pagamento. Não tente de novo: esta página se atualiza sozinha.
            <PendingPoller orderId={order.id} />
          </Alert>
        ) : <CheckoutPanel
          orderId={order.id}
          expiresAt={order.expiresAt.toISOString()}
          initialNow={initialNow}
          isSimulated={order.isSimulated}
          pendingPix={pix ? { copyPaste: pix.pixCopyPaste, qrDataUrl } : null}
          pendingCheckoutUrl={pendingCheckoutUrl}
          cardProcessing={step === "card-processing"}
          cardAvailable={cardAvailable}
          maxInstallments={checkoutMaxInstallments()}
          termsPending={termsPending}
        />}
      </div>
      {/* Resumo com cara de ingresso: topo escuro, picote e os valores gravados pelo servidor. */}
      <Card className="h-fit overflow-hidden p-0 lg:sticky lg:top-24">
        <div className="bg-night px-5 py-4 text-white">
          <p className="text-xs font-semibold uppercase tracking-wide text-white/60">Pedido {order.publicCode}</p>
          <h2 className="mt-1 font-display text-lg font-bold">{order.event.title}</h2>
          <p className="mt-1 flex items-center gap-1.5 text-sm text-white/75">
            <CalendarDays className="size-4 text-lime" aria-hidden /> {formatEventDateTime(order.event.startsAt, order.event.timezone)}
          </p>
        </div>
        <div className="h-0 border-t-2 border-dashed border-border" aria-hidden />
        <div className="p-5">
        <OrderSummary items={order.items} subtotalCents={order.subtotalCents} serviceFeeCents={order.serviceFeeCents} totalCents={order.totalCents} discountCents={order.discountCents} couponCode={order.couponCode} />
        <p className="mt-4 text-xs text-muted-foreground">
          Vendido por {order.event.organization.name}. A plataforma intermedeia a venda; a realização do evento é responsabilidade do organizador.
        </p>
        <p className="mt-3 flex items-center gap-1.5 text-xs font-semibold text-success">
          <Lock className="size-3.5" aria-hidden /> Ingressos emitidos só depois da confirmação do pagamento.
        </p>
        </div>
      </Card>
    </div>
  );
}
