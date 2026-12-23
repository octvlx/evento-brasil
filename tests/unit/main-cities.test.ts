import { describe, expect, it } from "vitest";
import { mainCities } from "@/lib/main-cities";

const city = (name: string, events: number, isFeatured = false) => ({ name, events, isFeatured });
const names = (list: { name: string }[]) => list.map((c) => c.name);

describe("cidades em destaque", () => {
  it("sem destaque marcado, mostra as com mais eventos; empate por nome", () => {
    expect(names(mainCities([city("Apiaí", 1), city("Franca", 9), city("Passos", 3), city("Batatais", 3), city("Jaú", 2)]))).toEqual(["Franca", "Batatais", "Passos", "Jaú"]);
  });
  it("as marcadas no admin vêm primeiro e as com mais eventos completam", () => {
    expect(names(mainCities([city("Apiaí", 1, true), city("Franca", 9), city("Passos", 3), city("Batatais", 4), city("Jaú", 2)]))).toEqual(["Apiaí", "Franca", "Batatais", "Passos"]);
  });
  it("aceita mais marcadas que o mínimo, até o teto de 8", () => {
    const marked = [..."ABCDEFGHIJ"].map((n) => city(n, 1, true));
    expect(mainCities(marked.slice(0, 5))).toHaveLength(5);
    expect(names(mainCities(marked))).toEqual([..."ABCDEFGH"]);
  });
  it("poucas cidades: só as marcadas (a lista completa já basta)", () => {
    expect(mainCities([city("Franca", 9), city("Passos", 3)])).toEqual([]);
    expect(names(mainCities([city("Franca", 9), city("Passos", 3, true)]))).toEqual(["Passos"]);
  });
});
