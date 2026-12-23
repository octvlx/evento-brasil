import { describe, expect, it } from "vitest";
import { eventCardDate } from "@/lib/datetime";

describe("eventCardDate", () => {
  const date = new Date("2026-12-26T01:00:00Z"); // 25/12, 22h em São Paulo
  it("mostra dia da semana, data e hora no fuso do evento", () => {
    expect(eventCardDate(date, "America/Sao_Paulo")).toBe("sex, 25 dez · 22:00");
    expect(eventCardDate(date, "America/Noronha")).toBe("sex, 25 dez · 23:00");
  });
  it("sem horário informado, mostra só a data", () => {
    expect(eventCardDate(date, "America/Sao_Paulo", false)).toBe("sex, 25 dez");
  });
});
