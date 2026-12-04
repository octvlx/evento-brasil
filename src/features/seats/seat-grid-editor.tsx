"use client";

import { Fragment, useEffect, useState, useTransition } from "react";
import { Plus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Input, Label } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";
import { disableSeatingAction, getSeatGridAction, saveSeatGridAction } from "@/features/organizer/actions";
import { compressNumbers, describeSeats, MAX_SEAT_NUMBER, planSeatRows, seatLabel, type SeatRowRanges } from "./seat-ranges";

type RangeDraft = { from: string; to: string };
type RowDraft = { row: string; ranges: RangeDraft[] };
type Status = "FREE" | "TAKEN" | "BLOCKED";
type Other = { row: string; number: number; label: string; ticketTypeName: string };

const emptyRange = (): RangeDraft => ({ from: "", to: "" });
const key = (row: string, number: number) => `${row}:${number}`;

const nextRowName = (rows: RowDraft[]) => {
  const used = new Set(rows.map((r) => r.row));
  for (let i = 0; i < 26 * 27; i++) {
    const name = i < 26 ? String.fromCharCode(65 + i) : String.fromCharCode(64 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26));
    if (!used.has(name)) return name;
  }
  return "";
};

/** Rascunho → faixas numéricas (campo vazio vira NaN e a validação explica). */
const toRanges = (rows: RowDraft[]): SeatRowRanges[] =>
  rows.map((r) => ({ row: r.row, ranges: r.ranges.map((g) => ({ from: g.from.trim() ? Number(g.from) : Number.NaN, to: g.to.trim() ? Number(g.to) : Number.NaN })) }));

/** Números de cada fileira para a prévia, mesmo com o rascunho incompleto: só as faixas legíveis. */
function previewNumbers(rows: SeatRowRanges[]) {
  const out = new Map<string, Set<number>>();
  for (const r of rows) {
    const set = out.get(r.row) ?? new Set<number>();
    for (const g of r.ranges)
      if (Number.isInteger(g.from) && Number.isInteger(g.to) && g.from >= 1 && g.from <= g.to && g.to <= MAX_SEAT_NUMBER && g.to - g.from < 200)
        for (let n = g.from; n <= g.to; n++) set.add(n);
    out.set(r.row, set);
  }
  return out;
}

/**
 * Editor da grade de assentos de um tipo de ingresso: fileiras com uma ou mais faixas
 * ("A, do 11 ao 20") e clique no assento para bloquear/desbloquear. Assentos de outros
 * tipos do mesmo evento aparecem em cinza e não podem ser usados; assentos já reservados
 * ou vendidos não podem ser bloqueados nem removidos. O servidor confere tudo de novo.
 * O mapa define a quantidade do tipo: se ela muda, o organizador confirma antes de salvar.
 */
export function SeatGridEditor({ ticketTypeId, onClose }: { ticketTypeId: string; onClose: () => void }) {
  const [rows, setRows] = useState<RowDraft[] | null>(null);
  const [blocked, setBlocked] = useState<Set<string>>(new Set());
  const [taken, setTaken] = useState<Set<string>>(new Set());
  const [others, setOthers] = useState<Other[]>([]);
  const [info, setInfo] = useState({ name: "", quantityTotal: 0, committed: 0 });
  const [confirmed, setConfirmed] = useState(false);
  const [seated, setSeated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();

  useEffect(() => {
    let alive = true;
    getSeatGridAction(ticketTypeId).then((res) => {
      if (!alive) return;
      if (!res.ok) return setError(res.error);
      const g = res.data;
      setSeated(g.seated);
      setInfo({ name: g.ticketTypeName, quantityTotal: g.quantityTotal, committed: g.committed });
      setOthers(g.others);
      // Mapa novo começa vazio: o organizador escolhe fileira e faixa.
      setRows(g.rows.map((r) => ({ row: r.row, ranges: compressNumbers(r.seats.map((s) => s.number)).map((x) => ({ from: String(x.from), to: String(x.to) })) })));
      const all = g.rows.flatMap((r) => r.seats);
      setBlocked(new Set(all.filter((s) => s.status === "BLOCKED").map((s) => s.label)));
      setTaken(new Set(all.filter((s) => s.status === "TAKEN").map((s) => s.label)));
    });
    return () => {
      alive = false;
    };
  }, [ticketTypeId]);

  if (!rows) return <p className="text-sm text-muted-foreground">{error ?? "Carregando assentos…"}</p>;

  const parsed = toRanges(rows);
  const plan = planSeatRows(parsed);
  const own = plan.ok ? plan.seats : [];
  const ownerOf = new Map(others.map((o) => [key(o.row, o.number), o.ticketTypeName]));
  const clashes = own.filter((s) => ownerOf.has(key(s.row, s.number)));
  const labels = new Set(own.map((s) => s.label));
  const blockedNow = [...blocked].filter((l) => labels.has(l));
  const total = own.length;
  const forSale = total - blockedNow.length;
  const quantityChanges = total > 0 && forSale !== info.quantityTotal;
  const problem = !plan.ok ? plan.error : clashes.length ? `Estes assentos já são de outro tipo de ingresso deste evento: ${describeSeats(clashes)}. Escolha outra fileira ou outra faixa.` : null;
  const canSave = !pending && total > 0 && !problem && forSale > 0 && (!quantityChanges || confirmed);

  const edit = (next: RowDraft[]) => {
    setRows(next);
    setSaved(false);
    setConfirmed(false);
  };
  const setRow = (i: number, patch: Partial<RowDraft>) => edit(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const setRange = (i: number, k: number, patch: Partial<RangeDraft>) => setRow(i, { ranges: rows[i].ranges.map((g, j) => (j === k ? { ...g, ...patch } : g)) });
  const toggle = (label: string) => {
    if (taken.has(label)) return;
    const next = new Set(blocked);
    if (next.has(label)) next.delete(label);
    else next.add(label);
    setBlocked(next);
    setSaved(false);
    setConfirmed(false);
  };
  const save = () =>
    start(async () => {
      const res = await saveSeatGridAction(ticketTypeId, { rows: parsed, blocked: blockedNow, confirmQuantityTotal: quantityChanges && confirmed ? forSale : undefined });
      if (!res.ok) return setError(res.error);
      setError(null);
      setSeated(true);
      setSaved(true);
      setConfirmed(false);
      setInfo({ ...info, quantityTotal: forSale });
    });
  const disable = () =>
    start(async () => {
      const res = await disableSeatingAction(ticketTypeId);
      if (!res.ok) return setError(res.error);
      onClose();
    });

  // Prévia: fileiras deste tipo e, depois, as que só existem em outros tipos.
  const mine = previewNumbers(parsed);
  const othersByRow = new Map<string, Other[]>();
  for (const o of others) othersByRow.set(o.row, [...(othersByRow.get(o.row) ?? []), o]);
  const previewRows = [...new Set([...rows.map((r) => r.row).filter(Boolean), ...othersByRow.keys()])];
  const othersSummary = [...new Set(others.map((o) => o.ticketTypeName))].map((name) => ({ name, seats: describeSeats(others.filter((o) => o.ticketTypeName === name)) }));

  return (
    <div className="mt-3 space-y-4 rounded-2xl border border-secondary/40 bg-secondary/5 p-4" data-testid="seat-grid-editor">
      <div>
        <p className="font-semibold">Lugar marcado</p>
        <p className="text-xs text-muted-foreground">
          Informe a fileira e a faixa de assentos (ex.: fileira A, do 11 ao 20). Uma fileira pode ter várias faixas. Toque num assento para bloqueá-lo (corredor, câmera, cortesia). A
          quantidade à venda passa a ser o número de assentos livres.
        </p>
      </div>
      {othersSummary.length > 0 && (
        <div className="rounded-xl bg-muted px-3 py-2 text-xs text-muted-foreground" data-testid="seats-used-elsewhere">
          <p className="font-semibold text-foreground">Já usados por outros ingressos deste evento (em cinza na prévia):</p>
          <ul className="mt-1 space-y-0.5">
            {othersSummary.map((o) => (
              <li key={o.name}>
                {o.name}: {o.seats}
              </li>
            ))}
          </ul>
        </div>
      )}
      {rows.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma fileira ainda. Adicione uma fileira e diga de qual a qual assento ela vai.</p>}
      <ul className="space-y-3">
        {rows.map((r, i) => (
          <li key={i} className="rounded-xl border border-border bg-background p-3" aria-label={`Fileira ${r.row || i + 1}`}>
            <div className="flex flex-wrap items-start gap-2">
              <div>
                <Label htmlFor={`row-${i}`}>Fileira</Label>
                <Input id={`row-${i}`} className="mt-1 w-20 uppercase" maxLength={3} value={r.row} onChange={(e) => setRow(i, { row: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })} />
              </div>
              <div className="flex flex-col gap-2">
                {r.ranges.map((g, k) => (
                  <div key={k} className="flex flex-wrap items-end gap-2">
                    <div>
                      <Label htmlFor={`row-${i}-from-${k}`}>Do assento</Label>
                      <Input id={`row-${i}-from-${k}`} type="number" inputMode="numeric" min={1} max={MAX_SEAT_NUMBER} className="mt-1 w-24" value={g.from} onChange={(e) => setRange(i, k, { from: e.target.value })} />
                    </div>
                    <div>
                      <Label htmlFor={`row-${i}-to-${k}`}>Ao assento</Label>
                      <Input id={`row-${i}-to-${k}`} type="number" inputMode="numeric" min={1} max={MAX_SEAT_NUMBER} className="mt-1 w-24" value={g.to} onChange={(e) => setRange(i, k, { to: e.target.value })} />
                    </div>
                    {r.ranges.length > 1 && (
                      <Button variant="ghost" size="sm" onClick={() => setRow(i, { ranges: r.ranges.filter((_, j) => j !== k) })} aria-label={`Remover faixa ${k + 1} da fileira ${r.row}`}>
                        <X aria-hidden />
                      </Button>
                    )}
                  </div>
                ))}
              </div>
              <div className="ml-auto flex gap-1 self-end">
                <Button variant="ghost" size="sm" onClick={() => setRow(i, { ranges: [...r.ranges, emptyRange()] })}>
                  <Plus aria-hidden /> Faixa
                </Button>
                <Button variant="ghost" size="sm" className="text-destructive" onClick={() => edit(rows.filter((_, j) => j !== i))} aria-label={`Remover fileira ${r.row}`}>
                  <Trash2 aria-hidden />
                </Button>
              </div>
            </div>
          </li>
        ))}
      </ul>
      <Button variant="outline" size="sm" onClick={() => edit([...rows, { row: nextRowName(rows), ranges: [emptyRange()] }])}>
        <Plus aria-hidden /> Adicionar fileira
      </Button>

      {previewRows.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-border bg-background p-3">
          <p className="mb-2 text-center text-xs font-semibold uppercase tracking-widest text-muted-foreground">Palco</p>
          <div className="space-y-1">
            {previewRows.map((row) => {
              const numbers = [...new Set([...(mine.get(row) ?? []), ...(othersByRow.get(row) ?? []).map((o) => o.number)])].sort((a, b) => a - b);
              return (
                <div key={row} className="flex items-center gap-1">
                  <span className="w-8 shrink-0 text-right text-xs font-semibold text-muted-foreground">{row}</span>
                  {numbers.map((n, idx) => {
                    const label = seatLabel(row, n);
                    const gap = idx > 0 && n - numbers[idx - 1] > 1 ? <span aria-hidden className="w-3 shrink-0" /> : null;
                    const elsewhere = ownerOf.get(key(row, n));
                    if (elsewhere && !mine.get(row)?.has(n))
                      return (
                        <Fragment key={label}>
                          {gap}
                          <span
                            role="img"
                            aria-label={`${label}: do ingresso ${elsewhere}`}
                            title={`${label}: do ingresso ${elsewhere}`}
                            data-seat-elsewhere={label}
                            className="grid size-6 shrink-0 cursor-not-allowed place-items-center rounded bg-muted text-[9px] font-semibold text-muted-foreground/70 ring-1 ring-border"
                          >
                            {n}
                          </span>
                        </Fragment>
                      );
                    const status: Status = taken.has(label) ? "TAKEN" : blocked.has(label) ? "BLOCKED" : "FREE";
                    return (
                      <Fragment key={label}>
                        {gap}
                        <button
                          type="button"
                          onClick={() => toggle(label)}
                          disabled={status === "TAKEN" || !!elsewhere}
                          aria-label={`${label}: ${elsewhere ? `conflito com o ingresso ${elsewhere}` : status === "TAKEN" ? "ocupado" : status === "BLOCKED" ? "bloqueado" : "à venda"}`}
                          aria-pressed={status === "BLOCKED"}
                          className={cn(
                            "grid size-6 shrink-0 place-items-center rounded text-[9px] font-semibold",
                            elsewhere && "cursor-not-allowed bg-destructive text-white",
                            !elsewhere && status === "FREE" && "bg-lime/70 text-night hover:bg-lime",
                            !elsewhere && status === "BLOCKED" && "bg-muted text-muted-foreground line-through",
                            !elsewhere && status === "TAKEN" && "cursor-not-allowed bg-night text-white",
                          )}
                        >
                          {n}
                        </button>
                      </Fragment>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {total} assentos · {blockedNow.length} bloqueados · {forSale} à venda{taken.size ? ` · ${taken.size} já reservados ou vendidos` : ""}
      </p>
      {problem && rows.some((r) => r.ranges.some((g) => g.from.trim() && g.to.trim())) && (
        <Alert variant="danger" data-testid="seat-grid-problem">
          {problem}
        </Alert>
      )}
      {!problem && quantityChanges && forSale > 0 && (
        <div className="rounded-xl border border-warning/30 bg-warning-soft p-3 text-sm">
          <p>
            O mapa tem <strong>{forSale}</strong> {forSale === 1 ? "assento" : "assentos"} à venda e “{info.name}” tem quantidade <strong>{info.quantityTotal}</strong>. A quantidade do ingresso passa a ser a
            do mapa.
          </p>
          {forSale < info.committed && <p className="mt-1 text-destructive">Há {info.committed} ingressos vendidos ou reservados: deixe pelo menos esse número de assentos à venda.</p>}
          <label className="mt-2 flex items-center gap-2 font-medium">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
            Mudar a quantidade de “{info.name}” de {info.quantityTotal} para {forSale}
          </label>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <Button onClick={save} disabled={!canSave}>
          {pending ? "Salvando…" : "Salvar assentos"}
        </Button>
        <Button variant="ghost" onClick={onClose}>
          Fechar
        </Button>
        {seated && taken.size === 0 && (
          <Button variant="ghost" className="text-destructive" onClick={disable} disabled={pending}>
            Desligar lugar marcado
          </Button>
        )}
      </div>
      {saved && <Alert variant="success">Assentos salvos.</Alert>}
      {error && <Alert variant="danger">{error}</Alert>}
    </div>
  );
}
