// ZN — "Event"."searchText" (migração 20261203120000_event_search_text): o trigger guarda
// resumo + descrição com EXATAMENTE a normalização que a busca fazia na consulta, em toda
// escrita; a busca continua achando pela descrição e, sem a coluna, normaliza na hora.
import { beforeEach, expect, it } from "vitest";
import { Prisma } from "@/generated/prisma/client";
import { searchEvents } from "@/server/services/catalog";
import { norm } from "@/server/services/search-ranking";
import { db, makeEvent, makeOrg, makeUser, resetDb } from "../support/fixtures";

beforeEach(resetDb);

// Maiúsculas só sem acento: com collation C, lower() do Postgres não muda letra acentuada
// maiúscula (vale igual para a normalização antiga; a comparação abaixo é com ela).
const TRICKY = "  MUSICA ao vivo!! forró-pé-de-serra, ação & coração — são joão 2026 (ção) ñandu ÿ ";

async function stored(id: string) {
  const [row] = await db.$queryRaw<{ searchText: string | null; expected: string }[]>`
    SELECT "searchText", ${norm(Prisma.sql`coalesce(summary, '') || ' ' || description`)} AS expected FROM "Event" WHERE id = ${id}`;
  return row;
}

it("trigger grava a mesma normalização da consulta, na criação e em toda atualização", async () => {
  const event = await makeEvent(await makeOrg(await makeUser()));
  let row = await stored(event.id);
  expect(row.searchText).toBe(row.expected);

  await db.event.update({ where: { id: event.id }, data: { summary: "Resumo: Teatro & Cia", description: TRICKY } });
  row = await stored(event.id);
  expect(row.searchText).toBe(row.expected);
  expect(row.searchText).toContain(" musica ao vivo forro pe de serra acao coracao sao joao 2026 cao nandu y ");
  expect(row.searchText!.startsWith(" resumo teatro cia ")).toBe(true);

  // Escrever a coluna à mão não tem efeito: o trigger recalcula.
  await db.$executeRaw`UPDATE "Event" SET "searchText" = 'outra coisa' WHERE id = ${event.id}`;
  row = await stored(event.id);
  expect(row.searchText).toBe(row.expected);
});

it("busca acha pela descrição normalizada e, sem searchText, normaliza na hora", async () => {
  const event = await makeEvent(await makeOrg(await makeUser()));
  await db.event.update({ where: { id: event.id }, data: { description: TRICKY } });
  for (const q of ["musica", "forro", "coracao", "sao joao"]) {
    expect((await searchEvents(db, { q })).events.map((e) => e.id), q).toEqual([event.id]);
  }
  // Linha sem a coluna (como antes do preenchimento): o mesmo resultado.
  await db.$executeRawUnsafe(`ALTER TABLE "Event" DISABLE TRIGGER "Event_search_text"`);
  try {
    await db.$executeRaw`UPDATE "Event" SET "searchText" = NULL WHERE id = ${event.id}`;
  } finally {
    await db.$executeRawUnsafe(`ALTER TABLE "Event" ENABLE TRIGGER "Event_search_text"`);
  }
  expect((await stored(event.id)).searchText).toBeNull();
  expect((await searchEvents(db, { q: "coracao" })).events.map((e) => e.id)).toEqual([event.id]);
});
