import { describe, expect, it } from "vitest";
import { hrefWith, orderFilterNames, orderFilterQuery, parseOrderListParams } from "@/features/reports/order-filters";

describe("filtros da lista de pedidos na URL", () => {
  const names = orderFilterNames();
  const tx = orderFilterNames("t");

  it("lê os filtros válidos, com prefixo para a segunda lista da página", () => {
    const p = parseOrderListParams({ tde: "2026-11-01", tate: "2026-11-30", tevento: "ev1", tstatus: "reembolsado", tpagamento: "pix", tbusca: "  Maria  ", tpagina: "3" }, tx);
    expect(p).toMatchObject({ evento: "ev1", status: "reembolsado", method: "pix", q: "Maria", page: 3 });
    expect(p.period).toMatchObject({ de: "2026-11-01", ate: "2026-11-30" });
    // Sem prefixo, os parâmetros "t*" não valem.
    expect(parseOrderListParams({ tstatus: "pago" }, names).status).toBeNull();
  });

  it("ignora valores inválidos e listas repetidas", () => {
    const p = parseOrderListParams({ status: "PAID", pagamento: "boleto", pagina: "-2", de: "ontem", busca: ["a", "b"], evento: ["x", "y"] }, names);
    expect(p).toMatchObject({ status: null, method: null, page: 1, q: "a", evento: "x" });
    expect(p.period).toMatchObject({ de: "", from: null });
    expect(parseOrderListParams({ status: "toString", pagamento: "__proto__" }, names)).toMatchObject({ status: null, method: null });
    expect(parseOrderListParams({ busca: "x".repeat(300) }, names).q).toHaveLength(100);
  });

  it("monta links sem parâmetros vazios e com âncora", () => {
    const p = parseOrderListParams({ status: "pago", busca: "ABC" }, names);
    const q = orderFilterQuery(p, names, "");
    expect(hrefWith("/organizador", { ...q, pagina: "2" }, "#pedidos")).toBe("/organizador?status=pago&busca=ABC&pagina=2#pedidos");
    expect(hrefWith("/organizador", { de: "", status: undefined })).toBe("/organizador");
  });
});
