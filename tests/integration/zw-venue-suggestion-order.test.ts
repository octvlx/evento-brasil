// Sugestão de locais em ordem alfabética de pt-BR mesmo com a collation C do banco
// de produção (Neon, C.UTF-8): "Ágape" vem antes de "Zona", minúsculas no meio.
import { beforeEach, expect, it } from "vitest";
import { publicVenuesMatching } from "@/server/services/search-ranking";
import { db, makeEvent, makeOrg, makeUser, resetDb } from "../support/fixtures";

beforeEach(resetDb);

it("ordena os locais sugeridos sem acento nem caixa, como no português", async () => {
  const org = await makeOrg(await makeUser());
  for (const name of ["Zona Bar", "Ágape Bar", "bar do Centro", "Éden Bar", "Beco Bar"]) {
    const event = await makeEvent(org, { venueCapacity: 100 });
    await db.venue.update({ where: { id: event.venueId! }, data: { name } });
  }
  const names = (await publicVenuesMatching(db, "bar", 4)).map((v) => v.name);
  expect(names).toEqual(["Ágape Bar", "bar do Centro", "Beco Bar", "Éden Bar"]);
});
