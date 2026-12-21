"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { IdCard, Search, UserCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Input, Label, Select } from "@/components/ui/primitives";
import { MANUAL_CHECKIN_REASONS, MANUAL_CHECKIN_REASON_LABELS } from "@/lib/manual-checkin";
import type { CheckinResponse, ManualCheckinMatch } from "@/server/services/checkin";
import { manualCheckInAction, manualSearchAction } from "./actions";

const STATUS_LABEL: Record<ManualCheckinMatch["status"], string> = {
  VALID: "Válido",
  CHECKED_IN: "Já utilizado",
  REVOKED: "Cancelado",
};

/**
 * Entrada sem QR na portaria: busca o titular (só com internet), confere um documento com
 * foto e libera com o motivo. O servidor usa a mesma transição atômica da leitura do QR.
 */
export function ManualCheckin({ eventId }: { eventId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<ManualCheckinMatch[] | null>(null);
  const [picked, setPicked] = useState<ManualCheckinMatch | null>(null);
  const [reason, setReason] = useState<string>("NO_BATTERY");
  const [documentChecked, setDocumentChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CheckinResponse | null>(null);

  const reset = () => {
    setPicked(null);
    setDocumentChecked(false);
    setReason("NO_BATTERY");
  };

  async function search(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setResult(null);
    reset();
    setBusy(true);
    const r = await manualSearchAction(eventId, query);
    setBusy(false);
    if (r.ok) setMatches(r.data);
    else {
      setMatches(null);
      setError(r.error);
    }
  }

  async function admit() {
    if (!picked) return;
    setError(null);
    setBusy(true);
    const r = await manualCheckInAction(eventId, { code: picked.code, reason, documentChecked });
    setBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setResult(r.data);
    navigator.vibrate?.(r.data.result === "ADMITTED" ? 80 : [60, 60, 60, 60, 200]);
    setMatches(null);
    setQuery("");
    reset();
    router.refresh();
  }

  if (!open) {
    return (
      <Button type="button" variant="outline" className="mt-4 w-full" onClick={() => setOpen(true)}>
        <UserCheck aria-hidden /> Entrada sem QR (sem celular ou sem bateria)
      </Button>
    );
  }

  return (
    <section aria-labelledby="entrada-sem-qr" className="mt-4 space-y-3 rounded-2xl border border-border bg-card p-4 text-sm">
      <div className="flex items-center justify-between gap-2">
        <h2 id="entrada-sem-qr" className="font-bold">
          Entrada sem QR
        </h2>
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Fechar
        </Button>
      </div>
      <p className="text-muted-foreground">Busque o titular, confira um documento com foto e libere. Precisa de internet; fica registrado com o motivo e quem liberou.</p>
      <form className="flex gap-2" onSubmit={search}>
        <label className="sr-only" htmlFor="manual-search">
          Nome, e-mail ou código
        </label>
        <Input id="manual-search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Nome, e-mail ou código" autoComplete="off" minLength={3} maxLength={80} />
        <Button type="submit" variant="outline" disabled={busy || query.trim().length < 3}>
          <Search aria-hidden /> Buscar
        </Button>
      </form>

      {result && (
        <Alert variant={result.result === "ADMITTED" ? "success" : "warning"} role="status">
          <strong>{result.message}</strong>
          {result.ticket && (
            <>
              {" "}
              — {result.ticket.holderName ?? result.ticket.code} · {result.ticket.ticketTypeName}
              {result.ticket.seat ? ` · Assento ${result.ticket.seat}` : ""}
              {result.ticket.ticketKind === "HALF_PRICE" ? " · MEIA-ENTRADA: confira o comprovante" : ""}
            </>
          )}
        </Alert>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}

      {matches && matches.length === 0 && <p className="text-muted-foreground">Nenhum ingresso deste evento encontrado.</p>}
      {matches && matches.length > 0 && (
        <ul className="divide-y divide-border rounded-xl border border-border" aria-label="Ingressos encontrados">
          {matches.map((m) => (
            <li key={m.code}>
              <button
                type="button"
                className="flex w-full items-start justify-between gap-3 p-3 text-left hover:bg-muted aria-pressed:bg-secondary/10"
                aria-pressed={picked?.code === m.code}
                disabled={m.status !== "VALID"}
                onClick={() => {
                  setPicked(m);
                  setDocumentChecked(false);
                }}
              >
                <span className="min-w-0">
                  <strong className="block truncate">{m.holderName ?? "Sem nome no ingresso"}</strong>
                  <span className="block text-xs text-muted-foreground">
                    {m.ticketTypeName}
                    {m.seat ? ` · Assento ${m.seat}` : ""} · {m.code}
                    {m.emailHint ? ` · ${m.emailHint}` : ""}
                    {m.simulated ? " · TESTE" : ""}
                  </span>
                </span>
                <span className={m.status === "VALID" ? "shrink-0 font-semibold text-success" : "shrink-0 font-semibold text-destructive"}>{STATUS_LABEL[m.status]}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {picked && (
        <div className="space-y-3 rounded-xl border border-secondary/40 bg-secondary/5 p-3">
          <p>
            Liberar <strong>{picked.holderName ?? picked.code}</strong> ({picked.ticketTypeName})?
          </p>
          <div>
            <Label htmlFor="manual-reason">Motivo</Label>
            <Select id="manual-reason" className="mt-1.5" value={reason} onChange={(e) => setReason(e.target.value)}>
              {MANUAL_CHECKIN_REASONS.map((value) => (
                <option key={value} value={value}>
                  {MANUAL_CHECKIN_REASON_LABELS[value]}
                </option>
              ))}
            </Select>
          </div>
          <label className="flex items-start gap-2 font-semibold">
            <input type="checkbox" className="mt-1" checked={documentChecked} onChange={(e) => setDocumentChecked(e.target.checked)} />
            <span>
              <IdCard className="mr-1 inline size-4" aria-hidden />
              Conferi um documento com foto: o nome bate com o titular.
            </span>
          </label>
          <Button type="button" className="w-full" disabled={busy || !documentChecked} onClick={admit}>
            <UserCheck aria-hidden /> Liberar entrada
          </Button>
        </div>
      )}
    </section>
  );
}
