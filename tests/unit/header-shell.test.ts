import { describe, expect, it } from "vitest";
import { nextHeaderState } from "@/components/site/header-shell";

describe("header ao rolar", () => {
  it("no topo fica visível e sem sombra; rolando um pouco já ganha o estado 'rolado'", () => {
    expect(nextHeaderState({ y: 0, hidden: false }, 0, false)).toEqual({ y: 0, scrolled: false, hidden: false });
    expect(nextHeaderState({ y: 0, hidden: false }, 40, false)).toMatchObject({ scrolled: true, hidden: false });
  });

  it("some ao descer depois do topo e volta ao subir", () => {
    const down = nextHeaderState({ y: 200, hidden: false }, 260, false);
    expect(down.hidden).toBe(true);
    expect(nextHeaderState(down, 230, false).hidden).toBe(false);
  });

  it("ignora tremidas menores que o limite (não pisca)", () => {
    expect(nextHeaderState({ y: 300, hidden: true }, 297, false)).toEqual({ y: 300, scrolled: true, hidden: true });
  });

  it("perto do topo, ou com foco/menu aberto dentro dele, nunca some", () => {
    expect(nextHeaderState({ y: 50, hidden: false }, 120, false).hidden).toBe(false);
    expect(nextHeaderState({ y: 300, hidden: false }, 400, true).hidden).toBe(false);
  });
});
