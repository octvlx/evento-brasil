import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { Alert, Badge, Card, Skeleton } from "@/components/ui/primitives";
import { PageTitle } from "@/components/site/panel-shell";
import {
  ConnectPaymentButton,
  OrgImageField,
  ProfileSettingsForm,
} from "@/features/organizer/settings-forms";
import { db } from "@/server/db";
import { getPaymentAdapter } from "@/server/payments";
import { checkoutMaxInstallments, sellerCheckoutReadiness } from "@/server/payments/mercadopago";
import { mercadoPagoDisconnectBlockers, sandboxTokens } from "@/server/payments/mercadopago-oauth";
import { MercadoPagoDisconnectPanel } from "@/features/organizer/mercadopago-disconnect";
import { MP_DISCONNECT_BLOCKER_TEXT, MP_OTHER_ACCOUNT_REFUSED } from "@/lib/mercadopago-disconnect";
import { requireOrganizer } from "@/server/auth/organizer-context";
import { OrganizationDeletionPanel } from "@/features/organizer/organization-deletion";
import { latestOrganizationDeletionRequest, organizationDeletionBlockers } from "@/server/services/organization-deletion";
import { ORG_DELETION_BLOCKER_TEXT } from "@/lib/organization-deletion";
import { cardMethodsText, ORG_STATUS, PAYMENT_ACCOUNT_STATUS } from "@/lib/labels";

export const metadata: Metadata = { title: "Configurações", robots: { index: false } };

export default function SettingsPage({ searchParams }: { searchParams: Promise<{ mp?: string }> }) {
  return (
    <Suspense fallback={<Skeleton className="h-[700px]" />}>
      <Content searchParams={searchParams} />
    </Suspense>
  );
}

/** O checkout aceita PIX e cartão de crédito: mostra o que a conta conectada consegue receber. */
async function PixAvailability({ organizationId }: { organizationId: string }) {
  const readiness = await sellerCheckoutReadiness(db, organizationId);
  if (!readiness) return <p className="text-sm text-muted-foreground">Não foi possível verificar as formas de pagamento da conta Mercado Pago agora.</p>;
  if (!readiness.pix && !readiness.card)
    return (
      <Alert variant="danger" data-testid="mp-no-methods">
        A conta Mercado Pago conectada não oferece PIX nem cartão de crédito: os compradores não conseguirão pagar. Confira a conta no Mercado Pago (ou conecte outra) e recarregue esta página.
      </Alert>
    );
  return (
    <div className="space-y-1 text-sm" data-testid="mp-methods">
      <p className={readiness.pix ? "text-success" : "text-warning"}>
        PIX: {readiness.pix ? "disponível" : "indisponível — cadastre uma chave PIX na conta Mercado Pago para recebê-lo"}
      </p>
      <p className={readiness.card ? "text-success" : "text-warning"}>Cartão (crédito ou débito): {readiness.card ? "disponível" : "indisponível nesta conta"}</p>
    </div>
  );
}

async function Content({ searchParams }: { searchParams: Promise<{ mp?: string }> }) {
  const { mp } = await searchParams;
  const { org: activeOrg, can, membership, user } = await requireOrganizer("/organizador/configuracoes");
  if (!can("org:manage")) redirect("/organizador");
  const org = await db.organization.findUniqueOrThrow({
    where: { id: activeOrg.id },
    include: {
      mercadoPagoAccount: { select: { mercadoPagoUserId: true, revokedAt: true, tokenExpiresAt: true } },
      verifications: { orderBy: { createdAt: "desc" }, take: 1 },
    },
  });
  // Exclusão da organização: só o responsável (OWNER) pede; a plataforma decide.
  const isOwner = membership.role === "OWNER";
  const [deletionRequest, deletionBlockers, me] = isOwner
    ? await Promise.all([
        latestOrganizationDeletionRequest(db, user, org.id),
        organizationDeletionBlockers(db, org.id),
        db.user.findUnique({ where: { id: user.id }, select: { googleSubject: true } }),
      ])
    : [null, [], null];
  const mpConnected = !!org.mercadoPagoAccount && !org.mercadoPagoAccount.revokedAt;
  const [mpBlockers, mpUser] = mpConnected
    ? await Promise.all([mercadoPagoDisconnectBlockers(db, org.id), me ?? db.user.findUnique({ where: { id: user.id }, select: { googleSubject: true } })])
    : [[], null];
  const adapter = getPaymentAdapter();
  const v = org.verifications[0];
  // Mercado Pago ativo com credenciais de produção: a autorização OAuth habilita a venda.
  const realCharges = !adapter.isSimulated && adapter.id === "mercadopago" && !sandboxTokens();

  return (
    <>
      <PageTitle title="Configurações" subtitle={`${org.name} · ${ORG_STATUS[org.status].label}`} />
      <div className="space-y-6">
        {mp === "connected" && (
          <Alert variant="success">
            {realCharges ? "Conta Mercado Pago conectada. Os ingressos pagos já podem ser vendidos." : "Conta Mercado Pago autorizada. Pagamentos continuam no provedor configurado."}
          </Alert>
        )}
        {mp === "denied" && <Alert variant="warning">Autorização cancelada. Você pode tentar novamente.</Alert>}
        {mp === "other_account" && <Alert variant="warning">{MP_OTHER_ACCOUNT_REFUSED}</Alert>}
        {mp === "error" && <Alert variant="danger">Não foi possível concluir a conexão. Confira a configuração ou inicie uma nova autorização.</Alert>}
        {!mpConnected && org.mercadoPagoAccount?.revokedAt && (
          <Alert variant="warning" data-testid="mp-disconnected">
            Conta Mercado Pago desconectada: a venda de ingressos pagos está pausada. Reembolsos de vendas antigas exigem reconectar a mesma conta.
          </Alert>
        )}
        <Card className="space-y-3 p-6">
          <h2 className="font-display text-lg font-bold">Conta de recebimento</h2>
          <p className="text-sm">
            Status: <Badge variant={org.paymentAccountStatus === "CONNECTED" ? "success" : org.paymentAccountStatus === "SIMULATED" ? "warning" : "default"}>{PAYMENT_ACCOUNT_STATUS[org.paymentAccountStatus]}</Badge>
          </p>
          {adapter.isSimulated ? (
            <Alert variant="warning">
              Ambiente de desenvolvimento: pagamentos usam o provedor simulado. A conexão OAuth abaixo autoriza a conta do organizador; cobranças e repasses reais continuam desabilitados.
            </Alert>
          ) : adapter.id === "mercadopago" && adapter.supportedMethods.length > 0 ? (
            sandboxTokens() ? (
              <Alert variant="warning">
                Checkout Pro está configurado para PIX, cartão ({cardMethodsText(checkoutMaxInstallments())}) e saldo Mercado Pago. Valide o fluxo completo no sandbox antes de habilitar cobranças reais em produção.
              </Alert>
            ) : (
              <Alert>Pagamentos pelo Checkout Pro do Mercado Pago: PIX, cartão ({cardMethodsText(checkoutMaxInstallments())}) e saldo Mercado Pago, direto na sua conta.</Alert>
            )
          ) : adapter.id === "mercadopago" ? (
            <Alert variant="warning">
              Checkout Pro indisponível: confira credenciais OAuth, chave de criptografia e segredo de assinatura dos webhooks.
            </Alert>
          ) : (
            <Alert>O provedor de pagamentos está indisponível nesta configuração.</Alert>
          )}
          {adapter.id !== "mercadopago" && org.status === "APPROVED" && org.paymentAccountStatus === "NOT_CONNECTED" && <ConnectPaymentButton simulated={adapter.isSimulated} />}
          <p className="text-sm">Mercado Pago OAuth: {mpConnected ? "Autorizado" : "Não conectado ou requer nova autorização"}.{realCharges ? "" : " Esta autorização não habilita cobranças reais."}</p>
          {org.status === "APPROVED" && mpConnected && (
            <Suspense fallback={<p className="text-sm text-muted-foreground">Verificando PIX na conta Mercado Pago…</p>}>
              <PixAvailability organizationId={org.id} />
            </Suspense>
          )}
          {org.status === "APPROVED" && (
            <form action="/api/mercadopago/connect" method="post">
              <button className="underline" type="submit">{mpConnected ? "Autorizar novamente Mercado Pago" : org.mercadoPagoAccount ? "Conectar Mercado Pago novamente" : "Conectar Mercado Pago"}</button>
            </form>
          )}
          {org.status === "APPROVED" && sandboxTokens() && (
            <p className="text-xs text-warning" data-testid="mp-oauth-sandbox">
              Modo sandbox: a autorização pede ao Mercado Pago credenciais de teste do vendedor. Depois de mudar essa configuração, autorize novamente.
            </p>
          )}
          {mpConnected && (
            <MercadoPagoDisconnectPanel blockers={mpBlockers.map((b) => MP_DISCONNECT_BLOCKER_TEXT[b])} needsPassword={!mpUser?.googleSubject} />
          )}
          {v && (
            <p className="text-xs text-muted-foreground">
              Documento cadastrado: {v.documentType} final {v.documentLast4} · {v.legalName}
            </p>
          )}
        </Card>

        <Card className="p-6">
          <h2 className="mb-4 font-display text-lg font-bold">Perfil público</h2>
          <ProfileSettingsForm description={org.description ?? ""} websiteUrl={org.websiteUrl ?? ""} instagramHandle={org.instagramHandle ?? ""} />
          <div className="mt-6 grid gap-6 border-t border-border pt-6 sm:grid-cols-[auto_1fr]">
            <OrgImageField kind="logo" url={org.logoUrl} />
            <OrgImageField kind="cover" url={org.coverUrl} />
          </div>
        </Card>

        {isOwner && (
          <Card className="border-destructive/30 p-6">
            <OrganizationDeletionPanel
              organizationName={org.name}
              latest={deletionRequest}
              blockers={deletionBlockers.map((b) => ORG_DELETION_BLOCKER_TEXT[b])}
              needsPassword={!me?.googleSubject}
            />
          </Card>
        )}
      </div>
    </>
  );
}
