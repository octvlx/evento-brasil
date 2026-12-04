import { describe, expect, it } from "vitest";
import { compressNumbers, describeSeats, MAX_SEATS_PER_ROW, planSeatRows } from "@/features/seats/seat-ranges";

const plan = (rows: { row: string; ranges: { from: number; to: number }[] }[]) => planSeatRows(rows);
const error = (rows: Parameters<typeof plan>[0]) => {
  const r = plan(rows);
  return r.ok ? null : r.error;
};

describe("faixas de assentos", () => {
  it("expande fileira com faixa que não começa no 1 e várias faixas na mesma fileira", () => {
    const r = plan([{ row: "A", ranges: [{ from: 11, to: 13 }, { from: 20, to: 20 }] }]);
    expect(r).toEqual({
      ok: true,
      seats: [
        { row: "A", number: 11, label: "A11" },
        { row: "A", number: 12, label: "A12" },
        { row: "A", number: 13, label: "A13" },
        { row: "A", number: 20, label: "A20" },
      ],
    });
  });

  it("mapa vazio é válido e não tem assentos (o editor não inventa 'A, 1 a 10')", () => {
    expect(plan([])).toEqual({ ok: true, seats: [] });
  });

  it("recusa faixa invertida, vazia, sobreposta, fileira repetida ou nome inválido", () => {
    expect(error([{ row: "A", ranges: [{ from: 20, to: 11 }] }])).toMatch(/faixa inválida "do 20 ao 11"/);
    expect(error([{ row: "A", ranges: [{ from: Number.NaN, to: 5 }] }])).toMatch(/primeiro e o último/);
    expect(error([{ row: "A", ranges: [{ from: 0, to: 5 }] }])).toMatch(/a partir de 1/);
    expect(error([{ row: "A", ranges: [] }])).toMatch(/ao menos uma faixa/);
    expect(error([{ row: "A", ranges: [{ from: 1, to: 10 }, { from: 8, to: 12 }] }])).toMatch(/1 a 10 e 8 a 12 se sobrepõem/);
    expect(error([{ row: "A", ranges: [{ from: 1, to: 2 }] }, { row: "A", ranges: [{ from: 5, to: 6 }] }])).toMatch(/repetida/);
    expect(error([{ row: "A-1", ranges: [{ from: 1, to: 2 }] }])).toMatch(/até 3 letras/);
    expect(error([{ row: "A", ranges: [{ from: 1, to: MAX_SEATS_PER_ROW + 1 }] }])).toMatch(/por fileira/);
  });

  it("recusa fileiras que gerariam o mesmo rótulo (A + 11 e A1 + 1)", () => {
    expect(error([{ row: "A", ranges: [{ from: 11, to: 11 }] }, { row: "A1", ranges: [{ from: 1, to: 1 }] }])).toMatch(/mesmo assento A11/);
  });

  it("compacta números em faixas e descreve assentos por fileira", () => {
    expect(compressNumbers([3, 1, 2, 7, 7, 9, 8])).toEqual([
      { from: 1, to: 3 },
      { from: 7, to: 9 },
    ]);
    expect(describeSeats([...Array.from({ length: 10 }, (_, i) => ({ row: "A", number: i + 1 })), { row: "B", number: 3 }])).toBe("A1 a A10, B3");
  });
});
