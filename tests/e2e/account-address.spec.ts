import pg from "pg";
import { expect, test } from "@playwright/test";
import { login, USERS } from "./helpers";

async function sql<T extends pg.QueryResultRow>(query: string, values: unknown[] = []) {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    return (await client.query<T>(query, values)).rows;
  } finally {
    await client.end();
  }
}

// Minha conta: cadastra o endereço quando não há; depois altera. O checkout passa a mostrar o novo.
test("cadastrar e depois alterar o endereço em Minha conta; a revisão do checkout usa o novo", async ({ page }) => {
  test.skip(process.env.E2E_ISOLATED !== "1", "Only mutate disposable database fixtures.");
  await sql(`DELETE FROM "UserAddress" WHERE "userId" = (SELECT id FROM "User" WHERE email = $1)`, [USERS.customer]);

  await login(page, USERS.customer, "/minha-conta");
  await page.waitForURL(/\/minha-conta/);
  const card = page.locator("section").filter({ has: page.getByRole("heading", { name: "Endereço", exact: true }) });
  await expect(card.getByText("Nenhum endereço cadastrado.")).toBeVisible();
  await expect(card.getByRole("button", { name: "Alterar endereço" })).toHaveCount(0);

  // Cadastrar: CEP preenche rua, bairro, cidade e UF.
  await card.getByRole("button", { name: "Cadastrar endereço" }).click();
  await card.getByLabel("CEP").fill("01001-000");
  await card.getByRole("button", { name: "Buscar CEP" }).click();
  await expect(card.getByLabel("Rua")).toHaveValue("Praça da Sé");
  await expect(card.getByLabel("Estado")).toHaveValue("SP");
  await card.getByLabel("Número").fill("123");
  await card.getByLabel("Complemento (opcional)").fill("Sala 4");
  await card.getByRole("button", { name: "Salvar endereço" }).click();
  await expect(card.getByText("Endereço salvo.")).toBeVisible();
  const summary = card.getByTestId("buyer-address");
  await expect(summary).toContainText("Praça da Sé, 123");
  await expect(summary).toContainText("Sala 4");
  await expect(summary).toContainText("CEP: 01001-000");

  // Alterar: o formulário abre com o endereço atual.
  await card.getByRole("button", { name: "Alterar endereço" }).click();
  await expect(card.getByLabel("Número")).toHaveValue("123");
  await card.getByLabel("CEP").fill("01310-930");
  await card.getByRole("button", { name: "Buscar CEP" }).click();
  await expect(card.getByLabel("Rua")).toHaveValue("Avenida Paulista");
  await card.getByLabel("Número").fill("1000");
  await card.getByLabel("Complemento (opcional)").fill("");
  await card.getByRole("button", { name: "Salvar endereço" }).click();
  await expect(summary).toContainText("Avenida Paulista, 1000");
  await expect(summary).toContainText("Bela Vista — São Paulo/SP");
  await expect(summary).not.toContainText("Sala 4");

  // Persistido e único por usuário.
  await page.reload();
  await expect(card.getByTestId("buyer-address")).toContainText("Avenida Paulista, 1000");
  const rows = await sql<{ n: string }>(`SELECT count(*)::text AS n FROM "UserAddress" a JOIN "User" u ON u.id = a."userId" WHERE u.email = $1`, [USERS.customer]);
  expect(rows[0].n).toBe("1");

  // O checkout usa o endereço atualizado.
  await page.goto("/eventos/festival-litoral-sonoro-rio-de-janeiro");
  await page.locator("li").filter({ hasText: "Lote promocional" }).getByRole("button", { name: "Aumentar" }).click();
  await page.getByRole("button", { name: "Continuar para revisão" }).click();
  await page.waitForURL(/\/checkout\/revisao\//);
  await expect(page.getByTestId("buyer-address")).toContainText("Avenida Paulista, 1000");
});
