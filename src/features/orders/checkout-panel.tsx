"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Check, Copy, CreditCard, FlaskConical, Loader2, QrCode, TimerReset } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/primitives";
import { cardMethodsText } from "@/lib/labels";
import { cn } from "@/lib/utils";
import { TermsReaccept } from "@/features/auth/terms-reaccept";
import { simulatePaymentAction, startPaymentAction } from "./actions";
import { PendingPoller } from "./order-actions";

interface Props {
  orderId: string;
  expiresAt: string;
  initialNow: number;
  isSimulated: boolean;
  pendingPix: { copyPaste: string | null; qrDataUrl: string | null } | null;
  pendingCheckoutUrl: string | null;
  /** Há uma tentativa com cartão pendente no provedor: não oferecer nova tentativa. */
  cardProcessing: boolean;
  /** Há versão vigente dos termos não aceita pelo comprador (R10). */
  termsPending: boolean;
  /** O provedor aceita cartão de crédito (Mercado Pago: Checkout Pro). */
  cardAvailable: boolean;
  /** Máximo de parcelas no crédito (1 = só à vista). */
  maxInstallments: number;
}

function mercadoPagoCheckoutUrl(value: string) {
  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    !["www.mercadopago.com.br", "mercadopago.com.br", "sandbox.mercadopago.com.br"].includes(url.hostname)
  ) throw new Error("Invalid Mercado Pago URL");
  return url.href;
}

function useCountdown(target: string, initialNow: number) {
  const [left, setLeft] = useState(() => new Date(target).getTime() - initialNow);
  useEffect(() => {
    const t = setInterval(() => setLeft(new Date(target).getTime() - Date.now()), 1000);
    return () => clearInterval(t);
  }, [target]);
  return Math.max(0, left);
}

function PixCode({ code }: { code: string }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">PIX copia e cola</p>
      <code className={cn("block rounded-xl bg-muted px-3 py-2.5 text-xs", copied === false ? "break-all select-all" : "truncate")}>{code}</code>
      <Button type="button" variant="accent" className="w-full" onClick={copy}>
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />} {copied ? "Código copiado" : "Copiar código PIX"}
      </Button>
      <p className="sr-only" role="status">{copied ? "Código PIX copiado." : ""}</p>
      {copied === false && <p className="text-xs text-warning">Não foi possível copiar. Selecione o código acima e copie.</p>}
    </div>
  );
}

export function CheckoutPanel({ orderId, expiresAt, initialNow, isSimulated, pendingPix, pendingCheckoutUrl, cardProcessing, termsPending, cardAvailable, maxInstallments }: Props) {
  const cardEnabled = isSimulated || cardAvailable;
  const router = useRouter();
  const [method, setMethod] = useState<"PIX" | "CREDIT_CARD">("PIX");
  const [cardOutcome, setCardOutcome] = useState<"approve" | "decline">("approve");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [termsRequired, setTermsRequired] = useState(termsPending);
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [pending, start] = useTransition();
  const left = useCountdown(expiresAt, initialNow);
  const mm = String(Math.floor(left / 60000)).padStart(2, "0");
  const ss = String(Math.floor((left % 60000) / 1000)).padStart(2, "0");
  const expired = left === 0;

  const pay = () =>
    start(async () => {
      setError(null);
      const res = await startPaymentAction(orderId, method, method === "CREDIT_CARD" && isSimulated ? cardOutcome : undefined, termsRequired ? acceptTerms : undefined);
      if (!res.ok) {
        setError(res.error);
        if (res.code === "TERMS_REQUIRED") setTermsRequired(true);
        // O pedido mudou de estado (pago, expirado ou tentativa em andamento): a página
        // recarregada mostra o estado real ou leva ao pedido.
        if (res.code === "INVALID_STATE") router.refresh();
        return;
      }
      if (res.data.checkoutUrl) {
        try {
          window.location.assign(mercadoPagoCheckoutUrl(res.data.checkoutUrl));
        } catch {
          setError("Não foi possível abrir o checkout do Mercado Pago. Atualize a página e tente novamente.");
        }
        return;
      }
      if (method === "CREDIT_CARD") {
        if (res.data.status === "FAILED") setError("Pagamento recusado. Tente outro cartão ou pague com PIX.");
        else router.push(`/pedido/${orderId}`);
      } else if (res.data.status === "FAILED") setError("Não foi possível gerar o PIX. Tente novamente ou pague com cartão.");
    });

  const simulate = (action: "approve" | "reject" | "expire") =>
    start(async () => {
      setError(null);
      const res = await simulatePaymentAction(orderId, action);
      if (!res.ok) return setError(res.error);
      setInfo(`Webhook simulado processado: ${res.data.result}`);
      router.push(`/pedido/${orderId}`);
    });

  return (
    <div className="space-y-5">
      <div className={cn("flex items-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold", expired ? "bg-destructive-soft text-destructive" : "bg-warning-soft text-warning")}>
        <TimerReset className="size-4" aria-hidden />
        {expired ? "Reserva expirada. Volte ao evento para tentar novamente." : <span>Ingressos reservados por <span className="tabular-nums">{mm}:{ss}</span></span>}
      </div>

      {cardProcessing ? (
        <div className="space-y-4 rounded-2xl border border-border p-5">
          <h2 className="flex items-center gap-2 font-display text-lg font-bold">
            <Loader2 className="size-5 animate-spin text-secondary motion-reduce:animate-none" aria-hidden /> Pagamento com cartão em processamento
          </h2>
          <p className="text-sm text-muted-foreground">
            Estamos aguardando a resposta da operadora do cartão. Não tente pagar de novo: assim que houver confirmação, seus ingressos são emitidos e você recebe um e-mail.
          </p>
          <Button variant="outline" className="w-full" onClick={() => router.push(`/pedido/${orderId}`)}>
            Acompanhar pedido
          </Button>
        </div>
      ) : pendingCheckoutUrl ? (
        <div className="space-y-4 rounded-2xl border border-border p-5">
          <h2 className="font-display text-lg font-bold">Pagamento pendente no Mercado Pago</h2>
          <p className="text-sm text-muted-foreground">
            Continue o pagamento na página segura do Mercado Pago. A confirmação dos ingressos será feita pelo provedor.
          </p>
          <Button className="w-full" onClick={() => {
            try {
              window.location.assign(mercadoPagoCheckoutUrl(pendingCheckoutUrl));
            } catch {
              setError("Não foi possível abrir o checkout do Mercado Pago. Atualize a página e tente novamente.");
            }
          }}>
            Continuar no Mercado Pago
          </Button>
          <Button variant="outline" className="w-full" onClick={() => router.push(`/pedido/${orderId}`)}>
            Acompanhar pedido
          </Button>
        </div>
      ) : pendingPix && expired ? (
        <div className="rounded-2xl border border-border p-5">
          <h2 className="font-display text-lg font-bold">O código PIX venceu</h2>
          <p className="mt-2 text-sm text-muted-foreground">Não pague este código. Se você já pagou, estamos conferindo a confirmação e esta página se atualiza sozinha.</p>
          <PendingPoller orderId={orderId} />
        </div>
      ) : pendingPix ? (
        <div className="space-y-4 rounded-2xl border border-border p-5">
          <h2 className="flex items-center gap-2 font-display text-lg font-bold">
            <QrCode className="size-5 text-secondary" aria-hidden /> Pague com PIX
          </h2>
          {pendingPix.qrDataUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={pendingPix.qrDataUrl} alt="QR code PIX" className="mx-auto size-56 rounded-xl bg-white p-2" />
          )}
          {pendingPix.copyPaste && <PixCode code={pendingPix.copyPaste} />}
          <p className="text-sm text-muted-foreground">
            Abra o app do seu banco, escaneie o QR code ou cole o código e pague. Depois volte para esta página: seus ingressos aparecem aqui sozinhos assim que o pagamento for confirmado. Não é preciso enviar comprovante.
          </p>
          {!isSimulated && (
            <p className="text-xs text-muted-foreground">
              O Mercado Pago pode enviar um e-mail de &quot;pagamento pendente&quot; quando o código é gerado. É normal: se você já pagou, ignore.
            </p>
          )}
          <p className="flex items-center gap-2 text-sm font-semibold">
            <Loader2 className="size-4 animate-spin text-secondary motion-reduce:animate-none" aria-hidden /> Aguardando o pagamento…
          </p>
          <PendingPoller orderId={orderId} />
        </div>
      ) : (
        <div className="space-y-3">
          <fieldset className="grid gap-3 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-semibold">Forma de pagamento</legend>
            {(
              [
                ["PIX", "PIX", "Aprovação em segundos", QrCode],
                [
                  "CREDIT_CARD",
                  isSimulated ? "Cartão de crédito (simulado)" : "Cartão pelo Mercado Pago",
                  isSimulated ? "Ambiente de teste" : cardEnabled ? cardMethodsText(maxInstallments).replace(/^./, (c) => c.toUpperCase()) : "Indisponível",
                  CreditCard,
                ],
              ] as const
            ).map(([value, label, hint, Icon]) => (
              <label
                key={value}
                className={cn(
                  "flex cursor-pointer items-center gap-3 rounded-2xl border p-4 transition",
                  method === value ? "border-secondary bg-secondary/5 ring-2 ring-secondary/30" : "border-border",
                  value === "CREDIT_CARD" && !cardEnabled && "pointer-events-none opacity-50",
                )}
              >
                <input type="radio" name="method" value={value} checked={method === value} onChange={() => setMethod(value)} className="sr-only" disabled={value === "CREDIT_CARD" && !cardEnabled} />
                <Icon className="size-5 text-secondary" aria-hidden />
                <span>
                  <span className="block font-semibold">{label}</span>
                  <span className="text-xs text-muted-foreground">{hint}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {method === "CREDIT_CARD" && !isSimulated && cardEnabled && maxInstallments > 1 && (
            <p className="text-sm text-muted-foreground">
              Você escolhe as parcelas no Mercado Pago. Se houver juros, eles aparecem lá antes de você confirmar o pagamento.
            </p>
          )}
          {method === "CREDIT_CARD" && isSimulated && (
            <div className="rounded-xl bg-muted p-3 text-sm">
              <p className="mb-2 font-semibold">Resultado simulado do cartão</p>
              <div className="flex gap-4">
                {(["approve", "decline"] as const).map((o) => (
                  <label key={o} className="flex items-center gap-1.5">
                    <input type="radio" checked={cardOutcome === o} onChange={() => setCardOutcome(o)} /> {o === "approve" ? "Aprovar" : "Recusar"}
                  </label>
                ))}
              </div>
            </div>
          )}
          {termsRequired && <TermsReaccept checked={acceptTerms} onChange={setAcceptTerms} />}
          <Button size="lg" variant="accent" className="w-full" onClick={pay} disabled={pending || expired || (termsRequired && !acceptTerms)}>
            {pending ? "Processando…" : method === "PIX" ? "Gerar PIX" : isSimulated ? "Pagar com cartão" : "Continuar para Mercado Pago"}
          </Button>
        </div>
      )}

      {isSimulated && pendingPix && (
        <div className="rounded-2xl border-2 border-dashed border-warning/60 bg-warning-soft/40 p-4">
          <p className="flex items-center gap-2 text-sm font-bold text-warning">
            <FlaskConical className="size-4" aria-hidden /> Simulador de pagamentos — somente desenvolvimento
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Altera o estado no provedor fictício e envia um webhook assinado, que passa pela mesma verificação e confirmação do provedor real. Nenhum dinheiro é movimentado.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => simulate("approve")} disabled={pending}>
              Aprovar PIX
            </Button>
            <Button size="sm" variant="outline" onClick={() => simulate("reject")} disabled={pending}>
              Recusar
            </Button>
            <Button size="sm" variant="outline" onClick={() => simulate("expire")} disabled={pending}>
              Expirar
            </Button>
          </div>
        </div>
      )}

      {info && <Alert variant="success">{info}</Alert>}
      {error && <Alert variant="danger">{error}</Alert>}
    </div>
  );
}
