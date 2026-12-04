import { describe, expect, it } from "vitest";
import { initialsOf } from "@/lib/initials";
import { activeNavIndex, mobileNavHidden } from "@/components/site/mobile-nav";

describe("avatar do menu da conta", () => {
  it("usa a primeira e a última palavra do nome", () => {
    expect(initialsOf("Maria da Silva")).toBe("MS");
    expect(initialsOf("  ana ")).toBe("A");
    expect(initialsOf("")).toBe("?");
    expect(initialsOf("Produtora (demo)")).toBe("PD");
    expect(initialsOf("Élida ---")).toBe("É");
  });
});

describe("barra inferior do celular", () => {
  it("marca o item da seção atual", () => {
    expect(activeNavIndex("/")).toBe(0);
    expect(activeNavIndex("/eventos/show")).toBe(1);
    expect(activeNavIndex("/cidades/sao-paulo-sp")).toBe(1);
    // Pedidos e checkout contam como Ingressos.
    expect(activeNavIndex("/meus-pedidos")).toBe(3);
    expect(activeNavIndex("/checkout/abc")).toBe(3);
    expect(activeNavIndex("/minha-conta")).toBe(4);
  });

  it("Buscar nunca fica ativo; páginas sem seção ficam sem destaque", () => {
    expect(activeNavIndex("/ajuda")).toBe(-1);
    expect(activeNavIndex("/publique-seu-evento")).toBe(-1);
  });

  it("a barra do comprador some nas áreas de trabalho", () => {
    for (const p of ["/check-in", "/check-in/ev1", "/organizador", "/organizador/eventos/novo", "/admin", "/admin/organizadores"]) expect(mobileNavHidden(p)).toBe(true);
    for (const p of ["/", "/eventos", "/publique-seu-evento", "/organizadores/sonora", "/minha-conta"]) expect(mobileNavHidden(p)).toBe(false);
  });
});
