"use client";

import Link from "next/link";
import { useActionState, useEffect } from "react";
import { CheckCircle2, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Input, Label, Select, Textarea } from "@/components/ui/primitives";
import { trackPlatformEvent } from "@/features/tracking/ad-tracking";
import { submitProducerLeadAction } from "./actions";

// Mesmas opções do servidor (producer-leads.ts); o servidor revalida.
const EVENT_KINDS: [string, string][] = [
  ["SHOW", "Shows e música"],
  ["PARTY", "Festas e baladas"],
  ["THEATER", "Teatro e stand-up"],
  ["SPORTS", "Esporte"],
  ["CONFERENCE", "Palestras, cursos e congressos"],
  ["OTHER", "Outro"],
];
const VOLUMES: [string, string][] = [
  ["UP_TO_200", "Até 200 ingressos por mês"],
  ["UP_TO_1000", "De 200 a 1.000"],
  ["UP_TO_5000", "De 1.000 a 5.000"],
  ["OVER_5000", "Mais de 5.000"],
];

/** "Quero vender ingressos aqui": contato comercial com consentimento explícito. */
export function ProducerLeadForm() {
  const [state, action, pending] = useActionState(submitProducerLeadAction, undefined);
  const sent = !!state?.ok;
  // Contato enviado = "Lead" no Pixel da TICKET24 (só se ele foi aceito e carregado).
  useEffect(() => {
    if (sent) trackPlatformEvent("Lead");
  }, [sent]);

  if (state?.ok) {
    return (
      <div role="status" className="flex flex-col items-center gap-3 rounded-3xl border border-border bg-card p-8 text-center shadow-card" data-testid="lead-sent">
        <CheckCircle2 className="size-10 text-success" aria-hidden />
        <p className="font-display text-xl font-extrabold">Recebemos seu contato!</p>
        <p className="max-w-md text-sm text-muted-foreground">Nossa equipe vai falar com você pelo e-mail ou telefone informado. Se quiser adiantar, você já pode criar a conta da sua organização.</p>
      </div>
    );
  }

  return (
    <form action={action} className="grid gap-4 rounded-3xl border border-border bg-card p-5 shadow-card sm:grid-cols-2 sm:p-8" aria-busy={pending}>
      {state && !state.ok && (
        <Alert variant="danger" className="sm:col-span-2" role="alert">
          {state.error}
        </Alert>
      )}
      <div>
        <Label htmlFor="lead-name">Seu nome</Label>
        <Input id="lead-name" name="name" autoComplete="name" required maxLength={120} className="mt-1.5" />
      </div>
      <div>
        <Label htmlFor="lead-email">E-mail</Label>
        <Input id="lead-email" name="email" type="email" autoComplete="email" required maxLength={200} className="mt-1.5" />
      </div>
      <div>
        <Label htmlFor="lead-phone">
          WhatsApp ou telefone <span className="font-normal text-muted-foreground">(opcional)</span>
        </Label>
        <Input id="lead-phone" name="phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="(11) 99999-9999" className="mt-1.5" />
      </div>
      <div>
        <Label htmlFor="lead-org">
          Produtora ou coletivo <span className="font-normal text-muted-foreground">(opcional)</span>
        </Label>
        <Input id="lead-org" name="organization" autoComplete="organization" maxLength={120} className="mt-1.5" />
      </div>
      <div>
        <Label htmlFor="lead-city">
          Cidade <span className="font-normal text-muted-foreground">(opcional)</span>
        </Label>
        <Input id="lead-city" name="city" autoComplete="address-level2" maxLength={120} className="mt-1.5" />
      </div>
      <div>
        <Label htmlFor="lead-kind">Tipo de evento</Label>
        <Select id="lead-kind" name="eventKind" required defaultValue="" className="mt-1.5">
          <option value="" disabled>
            Escolha
          </option>
          {EVENT_KINDS.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </Select>
      </div>
      <div className="sm:col-span-2">
        <Label htmlFor="lead-volume">Quantos ingressos você vende por mês, em média?</Label>
        <Select id="lead-volume" name="volume" required defaultValue="" className="mt-1.5">
          <option value="" disabled>
            Escolha
          </option>
          {VOLUMES.map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </Select>
      </div>
      <div className="sm:col-span-2">
        <Label htmlFor="lead-message">
          Conte sobre seus eventos <span className="font-normal text-muted-foreground">(opcional)</span>
        </Label>
        <Textarea id="lead-message" name="message" rows={3} maxLength={1000} className="mt-1.5" placeholder="Ex.: festa mensal para 500 pessoas, hoje vendo pela plataforma X" />
      </div>
      {/* Campo-isca contra robôs: escondido de pessoas e de leitores de tela. */}
      <div className="hidden" aria-hidden>
        <label htmlFor="lead-website">Site</label>
        <input id="lead-website" name="website" tabIndex={-1} autoComplete="off" />
      </div>
      <label className="flex items-start gap-3 text-sm sm:col-span-2">
        <input type="checkbox" name="consent" required className="mt-0.5 size-4 shrink-0 accent-[var(--night)]" />
        <span className="text-muted-foreground">
          Autorizo a TICKET24 a usar estes dados só para falar comigo sobre vender ingressos na plataforma, conforme a{" "}
          <Link href="/privacidade" className="font-semibold text-secondary hover:underline">
            Política de Privacidade
          </Link>
          .
        </span>
      </label>
      <div className="sm:col-span-2">
        <Button type="submit" variant="accent" size="lg" disabled={pending} className="w-full sm:w-auto">
          <Send aria-hidden /> {pending ? "Enviando…" : "Quero vender ingressos aqui"}
        </Button>
      </div>
    </form>
  );
}
