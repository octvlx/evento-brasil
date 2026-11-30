import { describe, expect, it } from "vitest";
import { linkConversion, rankLinks } from "@/features/organizer/tracking-links-manager";

describe("links de divulgadores", () => {
  it("conversão: pedidos pagos por clique, com uma casa decimal; sem cliques não tem taxa", () => {
    expect(linkConversion(0, 0)).toBeNull();
    expect(linkConversion(200, 3)).toBe(1.5);
    expect(linkConversion(3, 1)).toBe(33.3);
    // Pedido sem clique contado (link aberto em outro aparelho) não passa de 100%.
    expect(linkConversion(1, 4)).toBe(100);
  });

  it("ordena os ativos pelo valor vendido e deixa os arquivados no fim", () => {
    const l = (name: string, netTicketCents: number, archived = false) => ({ name, netTicketCents, archived, paidOrders: 0, clicks: 0 });
    expect(rankLinks([l("Ana", 5_000), l("Bia", 20_000, true), l("Caio", 12_000), l("Duda", 0)]).map((x) => x.name)).toEqual(["Caio", "Ana", "Duda", "Bia"]);
  });
});
