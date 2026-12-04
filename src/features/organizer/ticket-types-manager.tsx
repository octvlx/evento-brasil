"use client";

import { useState, useTransition } from "react";
import { Armchair, Copy, Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, Input, Label, Select } from "@/components/ui/primitives";
import { TICKET_KINDS, type TicketTypeInput } from "@/features/schemas";
import { TICKET_KIND } from "@/lib/labels";
import { centsToInput, formatBRL, parseBRLToCents } from "@/lib/money";
import { deleteTicketTypeAction, saveTicketTypeAction } from "./actions";
import { SeatGridEditor } from "@/features/seats/seat-grid-editor";
import { SalesUntilEventEndButton } from "./sales-until-event-end";

export interface ManagedTicketType {
  id: string;
  name: string;
  description: string | null;
  sector?: string | null;
  kind: string;
  priceCents: number;
  quantityTotal: number;
  quantitySold: number;
  quantityReserved: number;
  quantityRefunded: number;
  minPerOrder: number;
  maxPerOrder: number;
  salesStartLocal: string;
  salesEndLocal: string;
  requiresAttendeeInfo: boolean;
  isHidden: boolean;
  /** Lugar marcado: estoque vem da grade de assentos. */
  seated?: boolean;
}

const empty = { name: "", description: "", sector: "", kind: "GENERAL", price: "", quantityTotal: "100", minPerOrder: "1", maxPerOrder: "10", salesStartLocal: "", salesEndLocal: "", requiresAttendeeInfo: false, isHidden: false };

/** Estimativa por ingresso calculada no servidor com a regra de comissão vigente. */
export interface TicketEstimate {
  buyerPaysCents: number;
  organizerGetsCents: number;
  bearer: "ORGANIZER" | "BUYER";
}

export function TicketTypesManager({
  eventId,
  items,
  locked,
  estimates,
  allowDuplicate,
  eventEndLocal,
}: {
  eventId: string;
  /** Término do evento ("AAAA-MM-DDTHH:mm", horário local do evento) para o atalho "Até o fim do evento". */
  eventEndLocal?: string;
  items: ManagedTicketType[];
  locked?: boolean;
  estimates?: Record<string, TicketEstimate>;
  allowDuplicate?: boolean;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [seatsFor, setSeatsFor] = useState<string | null>(null);
  const [f, setF] = useState(empty);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const edit = (t: ManagedTicketType, copy = false) => {
    setEditing(copy ? "new" : t.id);
    setF({
      name: copy ? `${t.name} (cópia)` : t.name,
      description: t.description ?? "",
      sector: t.sector ?? "",
      kind: t.kind,
      price: centsToInput(t.priceCents),
      quantityTotal: String(t.quantityTotal),
      minPerOrder: String(t.minPerOrder),
      maxPerOrder: String(t.maxPerOrder),
      salesStartLocal: t.salesStartLocal,
      salesEndLocal: t.salesEndLocal,
      requiresAttendeeInfo: t.requiresAttendeeInfo,
      isHidden: t.isHidden,
    });
  };

  const save = () => {
    const priceCents = f.kind === "FREE" ? 0 : parseBRLToCents(f.price);
    if (priceCents === null) return setError("Preço inválido. Use o formato 49,90.");
    const input: TicketTypeInput = {
      id: editing && editing !== "new" ? editing : undefined,
      name: f.name,
      description: f.description || undefined,
      sector: f.sector || undefined,
      kind: f.kind as TicketTypeInput["kind"],
      priceCents,
      quantityTotal: Number(f.quantityTotal),
      minPerOrder: Number(f.minPerOrder),
      maxPerOrder: Number(f.maxPerOrder),
      salesStartLocal: f.salesStartLocal,
      salesEndLocal: f.salesEndLocal,
      requiresAttendeeInfo: f.requiresAttendeeInfo,
      isHidden: f.isHidden,
    };
    start(async () => {
      const res = await saveTicketTypeAction(eventId, input);
      if (!res.ok) return setError(res.error);
      setError(null);
      setEditing(null);
      setF(empty);
    });
  };

  const remove = (id: string) =>
    start(async () => {
      const res = await deleteTicketTypeAction(id);
      if (!res.ok) setError(res.error);
    });

  return (
    <div className="space-y-4">
      {items.length === 0 && <p className="text-sm text-muted-foreground">Nenhum ingresso cadastrado.</p>}
      <ul className="space-y-2">
        {items.map((t) => (
          <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border p-4">
            <div>
              <p className="font-semibold">
                {t.name} {t.sector && <span className="text-xs font-normal text-muted-foreground">· {t.sector}</span>} {t.isHidden && <span className="text-xs text-muted-foreground">(oculto)</span>}{" "}
                {t.seated && <span className="text-xs font-normal text-secondary">· lugar marcado</span>}
              </p>
              <p className="text-xs text-muted-foreground">
                {TICKET_KIND[t.kind]} · {t.priceCents ? formatBRL(t.priceCents) : "Gratuito"} · vendidos {t.quantitySold} · reservados {t.quantityReserved} · reembolsados {t.quantityRefunded} · total {t.quantityTotal}
              </p>
              {estimates?.[t.id] && (
                <p className="text-xs text-muted-foreground">
                  Comprador paga {formatBRL(estimates[t.id].buyerPaysCents)} · você recebe ≈ {formatBRL(estimates[t.id].organizerGetsCents)} por ingresso
                  {estimates[t.id].bearer === "BUYER"
                    ? " (taxa de serviço cobrada do comprador)"
                    : estimates[t.id].buyerPaysCents > t.priceCents
                      ? " (percentual descontado do repasse; valor fixo cobrado do comprador)"
                      : " (taxa da plataforma descontada do repasse)"}
                </p>
              )}
            </div>
            {!locked && (
              <div className="flex gap-1">
                <Button variant="ghost" size="sm" onClick={() => edit(t)}>
                  <Pencil aria-hidden /> Editar
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setSeatsFor(seatsFor === t.id ? null : t.id)} aria-expanded={seatsFor === t.id}>
                  <Armchair aria-hidden /> Assentos
                </Button>
                {allowDuplicate && (
                  <Button variant="ghost" size="sm" onClick={() => edit(t, true)} aria-label={`Duplicar ${t.name}`}>
                    <Copy aria-hidden /> Duplicar
                  </Button>
                )}
                {t.quantitySold + t.quantityReserved === 0 && (
                  <Button variant="ghost" size="sm" className="text-destructive" onClick={() => remove(t.id)} disabled={pending}>
                    <Trash2 aria-hidden /> Excluir
                  </Button>
                )}
              </div>
            )}
            {!locked && seatsFor === t.id && (
              <div className="w-full">
                <SeatGridEditor ticketTypeId={t.id} onClose={() => setSeatsFor(null)} />
              </div>
            )}
          </li>
        ))}
      </ul>

      {!locked &&
        (editing ? (
          <div className="grid gap-3 rounded-2xl border border-secondary/40 bg-secondary/5 p-4 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <Label htmlFor="tt-name">Nome</Label>
              <Input id="tt-name" className="mt-1.5" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Ex.: Pista, 1º lote" />
            </div>
            <div>
              <Label htmlFor="tt-kind">Tipo</Label>
              <Select id="tt-kind" className="mt-1.5" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
                {TICKET_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {TICKET_KIND[k]}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <Label htmlFor="tt-price">Preço (R$)</Label>
              <Input id="tt-price" className="mt-1.5" inputMode="decimal" value={f.kind === "FREE" ? "0,00" : f.price} disabled={f.kind === "FREE"} onChange={(e) => setF({ ...f, price: e.target.value })} placeholder="49,90" />
            </div>
            <div>
              <Label htmlFor="tt-qty">Quantidade</Label>
              <Input id="tt-qty" type="number" min={1} className="mt-1.5" value={f.quantityTotal} disabled={!!items.find((t) => t.id === editing)?.seated} onChange={(e) => setF({ ...f, quantityTotal: e.target.value })} />
              {items.find((t) => t.id === editing)?.seated && <p className="mt-1 text-xs text-muted-foreground">Lugar marcado: a quantidade vem dos assentos à venda. Para mudá-la, use Assentos.</p>}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label htmlFor="tt-min">Mín./pedido</Label>
                <Input id="tt-min" type="number" min={1} className="mt-1.5" value={f.minPerOrder} onChange={(e) => setF({ ...f, minPerOrder: e.target.value })} />
              </div>
              <div>
                <Label htmlFor="tt-max">Máx./pedido</Label>
                <Input id="tt-max" type="number" min={1} className="mt-1.5" value={f.maxPerOrder} onChange={(e) => setF({ ...f, maxPerOrder: e.target.value })} />
              </div>
            </div>
            <div>
              <Label htmlFor="tt-s">Início das vendas (opcional)</Label>
              <Input id="tt-s" type="datetime-local" className="mt-1.5" value={f.salesStartLocal} onChange={(e) => setF({ ...f, salesStartLocal: e.target.value })} />
            </div>
            <div>
              <Label htmlFor="tt-e">Fim das vendas (opcional)</Label>
              <Input id="tt-e" type="datetime-local" className="mt-1.5" value={f.salesEndLocal} onChange={(e) => setF({ ...f, salesEndLocal: e.target.value })} />
              <SalesUntilEventEndButton id="tt-e" eventEndLocal={eventEndLocal} missingHint="Informe o término do evento para usar este atalho." onPick={(v) => setF({ ...f, salesEndLocal: v })} />
            </div>
            <div className="flex flex-col justify-end gap-2 text-sm">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={f.requiresAttendeeInfo} onChange={(e) => setF({ ...f, requiresAttendeeInfo: e.target.checked })} /> Exigir nome por ingresso
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={f.isHidden} onChange={(e) => setF({ ...f, isHidden: e.target.checked })} /> Ocultar da venda
              </label>
            </div>
            <div className="sm:col-span-2">
              <Label htmlFor="tt-desc">Descrição (opcional)</Label>
              <Input id="tt-desc" className="mt-1.5" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
            </div>
            <div>
              <Label htmlFor="tt-sector">Setor (opcional)</Label>
              <Input id="tt-sector" className="mt-1.5" maxLength={60} value={f.sector} onChange={(e) => setF({ ...f, sector: e.target.value })} placeholder="Ex.: Pista, Camarote" aria-describedby="tt-sector-help" />
              <p id="tt-sector-help" className="mt-1 text-xs text-muted-foreground">Ingressos com o mesmo setor aparecem juntos na página do evento.</p>
            </div>
            <div className="flex gap-2 sm:col-span-3">
              <Button onClick={save} disabled={pending}>
                {pending ? "Salvando…" : "Salvar ingresso"}
              </Button>
              <Button variant="ghost" onClick={() => (setEditing(null), setF(empty), setError(null))}>
                Cancelar
              </Button>
            </div>
          </div>
        ) : (
          <Button variant="outline" onClick={() => setEditing("new")}>
            Adicionar tipo de ingresso
          </Button>
        ))}
      {error && <Alert variant="danger">{error}</Alert>}
    </div>
  );
}
