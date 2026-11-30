import { describe, expect, it } from "vitest";
import { fullRowsCount, fullRowsItemClass } from "@/components/site/full-rows-grid";

const visibleAt = (total: number, cols: 2 | 3 | 4) => {
  const bp = { 2: "sm", 3: "lg", 4: "xl" }[cols];
  const order = ["sm", "lg", "xl"];
  return Array.from({ length: total }, (_, i) => {
    // Lê as classes como o CSS faria: a última regra até o breakpoint vale.
    let shown = true;
    for (const c of fullRowsItemClass(i, total).split(" ").filter(Boolean)) {
      const [at, what] = c.split(":");
      if (order.indexOf(at) <= order.indexOf(bp)) shown = what === "block";
    }
    return shown;
  }).filter(Boolean).length;
};

describe("grade só com linhas completas", () => {
  it("conta os cards que cabem em linhas completas (todos, se não completam uma linha)", () => {
    expect(fullRowsCount(8, 3)).toBe(6);
    expect(fullRowsCount(8, 4)).toBe(8);
    expect(fullRowsCount(4, 3)).toBe(3);
    expect(fullRowsCount(2, 3)).toBe(2);
    expect(fullRowsCount(5, 2)).toBe(4);
  });

  it("8 cards: 8 com 2 colunas, 6 com 3, 8 com 4", () => {
    expect([visibleAt(8, 2), visibleAt(8, 3), visibleAt(8, 4)]).toEqual([8, 6, 8]);
  });

  it("4 cards (Perto de você): 4, 3 e 4; o quarto volta a aparecer com 4 colunas", () => {
    expect([visibleAt(4, 2), visibleAt(4, 3), visibleAt(4, 4)]).toEqual([4, 3, 4]);
    expect(fullRowsItemClass(3, 4)).toBe("lg:hidden xl:block");
  });

  it("poucos cards não somem e o primeiro nunca leva classe", () => {
    expect([visibleAt(2, 3), visibleAt(3, 4)]).toEqual([2, 3]);
    expect(fullRowsItemClass(0, 7)).toBe("");
  });
});
