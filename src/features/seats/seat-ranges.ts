// Faixas de assentos ("Fileira A, do 11 ao 20"): validação e expansão usadas pelo
// editor (prévia) e pelo serviço (regra). Sem dependências de servidor.

export const MAX_SEATS_PER_TYPE = 5000;
export const MAX_SEATS_PER_ROW = 200;
/** Maior número de assento aceito numa fileira. */
export const MAX_SEAT_NUMBER = 999;
export const MAX_RANGES_PER_ROW = 50;
export const ROW_NAME = /^[A-Z0-9]{1,3}$/;

export type SeatRange = { from: number; to: number };
export type SeatRowRanges = { row: string; ranges: SeatRange[] };
export type PlannedSeat = { row: string; number: number; label: string };

export const seatLabel = (row: string, number: number) => `${row}${number}`;

/** "1 a 10" ou "7" (faixa de um assento só). */
export const formatRange = (r: SeatRange) => (r.from === r.to ? `${r.from}` : `${r.from} a ${r.to}`);

/** Números soltos → faixas contíguas, em ordem: [1,2,3,7] → 1–3, 7–7. */
export function compressNumbers(numbers: Iterable<number>): SeatRange[] {
  const sorted = [...new Set(numbers)].sort((a, b) => a - b);
  const out: SeatRange[] = [];
  for (const n of sorted) {
    const last = out.at(-1);
    if (last && n === last.to + 1) last.to = n;
    else out.push({ from: n, to: n });
  }
  return out;
}

/**
 * Valida fileiras e faixas e devolve os assentos na ordem informada.
 * Recusa: nome de fileira inválido ou repetido, faixa vazia ou invertida, faixas que se
 * sobrepõem, fileira ou mapa grandes demais e dois assentos com o mesmo rótulo
 * (fileira "A1" assento 1 e fileira "A" assento 11 viram ambos "A11").
 */
export function planSeatRows(rows: readonly SeatRowRanges[]): { ok: true; seats: PlannedSeat[] } | { ok: false; error: string } {
  const fail = (error: string) => ({ ok: false as const, error });
  const names = new Set<string>();
  const seats: PlannedSeat[] = [];
  for (const r of rows) {
    if (!ROW_NAME.test(r.row)) return fail(`Fileira "${r.row}": use até 3 letras ou números (ex.: A, B, AA).`);
    if (names.has(r.row)) return fail(`Fileira ${r.row} repetida: junte as faixas numa fileira só.`);
    names.add(r.row);
    if (!r.ranges.length) return fail(`Informe ao menos uma faixa de assentos na fileira ${r.row}.`);
    if (r.ranges.length > MAX_RANGES_PER_ROW) return fail(`No máximo ${MAX_RANGES_PER_ROW} faixas por fileira.`);
    for (const g of r.ranges) {
      if (!Number.isInteger(g.from) || !Number.isInteger(g.to) || g.from < 1 || g.to < 1)
        return fail(`Fileira ${r.row}: informe o primeiro e o último assento da faixa (números a partir de 1).`);
      if (g.from > g.to) return fail(`Fileira ${r.row}: faixa inválida "do ${g.from} ao ${g.to}". O primeiro assento deve ser menor ou igual ao último.`);
      if (g.to > MAX_SEAT_NUMBER) return fail(`Fileira ${r.row}: o maior número de assento aceito é ${MAX_SEAT_NUMBER}.`);
    }
    const sorted = [...r.ranges].sort((a, b) => a.from - b.from);
    for (let i = 1; i < sorted.length; i++)
      if (sorted[i].from <= sorted[i - 1].to)
        return fail(`Fileira ${r.row}: as faixas ${formatRange(sorted[i - 1])} e ${formatRange(sorted[i])} se sobrepõem.`);
    const count = r.ranges.reduce((s, g) => s + g.to - g.from + 1, 0);
    if (count > MAX_SEATS_PER_ROW) return fail(`Fileira ${r.row}: no máximo ${MAX_SEATS_PER_ROW} assentos por fileira.`);
    for (const g of r.ranges) for (let n = g.from; n <= g.to; n++) seats.push({ row: r.row, number: n, label: seatLabel(r.row, n) });
    if (seats.length > MAX_SEATS_PER_TYPE) return fail(`No máximo ${MAX_SEATS_PER_TYPE} assentos por tipo de ingresso.`);
  }
  const labels = new Map<string, PlannedSeat>();
  for (const s of seats) {
    const other = labels.get(s.label);
    if (other) return fail(`A fileira ${other.row} (assento ${other.number}) e a fileira ${s.row} (assento ${s.number}) gerariam o mesmo assento ${s.label}. Renomeie uma das fileiras.`);
    labels.set(s.label, s);
  }
  return { ok: true, seats };
}

/** Assentos soltos → texto curto por fileira, na ordem em que as fileiras aparecem: "A1 a A10, B3". */
export function describeSeats(seats: readonly { row: string; number: number }[]): string {
  const byRow = new Map<string, number[]>();
  for (const s of seats) byRow.set(s.row, [...(byRow.get(s.row) ?? []), s.number]);
  return [...byRow]
    .flatMap(([row, nums]) => compressNumbers(nums).map((r) => (r.from === r.to ? seatLabel(row, r.from) : `${seatLabel(row, r.from)} a ${seatLabel(row, r.to)}`)))
    .join(", ");
}
