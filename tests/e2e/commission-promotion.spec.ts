import "dotenv/config";
import { test, expect } from "@playwright/test";
import pg from "pg";
import { login, USERS } from "./helpers";

// Cria uma promoção na regra de plataforma: só no banco descartável do E2E isolado.
test.describe("promoção de comissão", () => {
  test.skip(process.env.E2E_ISOLATED !== "1", "Altera a regra de plataforma: só no banco descartável do E2E isolado.");
  test.describe.configure({ mode: "serial" });

  let before: { id: string }[] = [];

  test.beforeAll(async () => {
    const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    before = (await client.query(`SELECT id FROM "CommissionRule" WHERE scope = 'PLATFORM' AND "activeTo" IS NULL`)).rows;
    await client.end();
  });

  test.afterAll(async () => {
    // Volta a regra padrão original para os outros testes.
    const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    const ids = before.map((r) => r.id);
    await client.query(`DELETE FROM "CommissionRule" WHERE scope = 'PLATFORM' AND NOT (id = ANY($1)) AND id NOT IN (SELECT "commissionRuleId" FROM "Order" WHERE "commissionRuleId" IS NOT NULL)`, [ids]);
    await client.query(`UPDATE "CommissionRule" SET "activeTo" = NULL WHERE id = ANY($1)`, [ids]);
    await client.end();
  });

  test("o admin cria a promoção com data de fim e o site mostra a oferta", async ({ page }) => {
    const until = new Date(Date.now() + 20 * 24 * 60 * 60_000);
    const iso = until.toISOString().slice(0, 10);
    const shown = `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

    await login(page, USERS.admin, "/admin/configuracoes");
    await page.waitForURL(/\/admin\/configuracoes/);
    await page.getByLabel("Comissão percentual (%)").fill("0");
    await page.getByLabel("Valor fixo por ingresso (centavos)").fill("150");
    await page.getByLabel("Quem paga a comissão percentual").selectOption("BUYER");
    await page.getByLabel("Promoção até (opcional)").fill(iso);
    await page.getByRole("button", { name: "Criar nova versão da regra" }).click();
    await expect(page.getByText("Nova versão da regra criada.")).toBeVisible();
    await expect(page.getByText("agendada", { exact: false }).first()).toBeVisible();

    await page.goto("/publique-seu-evento");
    const badge = page.getByTestId("promotion-badge");
    await expect(badge).toContainText("Promoção de inauguração");
    await expect(badge).toContainText("0% de comissão: só R$ 1,50 por ingresso, pagos pelo comprador");
    await expect(badge).toContainText(`Até ${shown}`);
    await expect(page.getByTestId("promotion-terms")).toContainText("Depois, a comissão padrão volta a ser de 7% por ingresso");

    await page.goto("/");
    await expect(page.getByText(`Promoção de inauguração até ${shown}:`)).toBeVisible();
    await expect(page.getByText("0% de comissão para a organização: só R$ 1,50 por ingresso", { exact: false })).toBeVisible();
  });
});
