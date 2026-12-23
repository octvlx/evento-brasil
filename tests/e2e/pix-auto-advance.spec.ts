import { expect, test } from "@playwright/test";
import pg from "pg";
import { login, proceedThroughReview, USERS } from "./helpers";

// O comprador paga no app do banco e não toca mais no site: a página do PIX precisa
// perceber a confirmação e abrir os ingressos sozinha.
test("PIX: QR code e código no site, e a página avança sozinha quando o pagamento é confirmado", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, USERS.customer, "/eventos/festival-litoral-sonoro-rio-de-janeiro");
  await page.locator("li").filter({ hasText: "Lote promocional" }).getByRole("button", { name: "Aumentar" }).click();
  await page.getByRole("button", { name: "Continuar para revisão" }).click();
  await proceedThroughReview(page);
  await page.getByRole("button", { name: "Gerar PIX" }).click();

  await expect(page.getByRole("img", { name: "QR code PIX" })).toBeVisible();
  await expect(page.getByText("Aguardando o pagamento…")).toBeVisible();
  await page.getByRole("button", { name: "Copiar código PIX" }).click();
  await expect(page.getByRole("button", { name: "Código copiado" })).toBeVisible();
  const code = await page.evaluate(() => navigator.clipboard.readText());
  expect(code).toMatch(/^SIMULADO-NAO-PAGUE-/);
  await page.screenshot({ path: test.info().outputPath("pix.png"), fullPage: true });
  // Sem pagamento, continua esperando.
  await page.waitForTimeout(4_000);
  expect(page.url()).toContain("/checkout/");

  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const { rowCount } = await client.query(`UPDATE "SimulatedProviderPayment" SET state = 'APPROVED' WHERE id = $1`, [code.replace("SIMULADO-NAO-PAGUE-", "")]);
    expect(rowCount).toBe(1);
  } finally {
    await client.end();
  }

  await page.waitForURL(/\/pedido\//, { timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Pagamento confirmado!" })).toBeVisible();
  await expect(page.locator('a[href^="/ingressos/"]').first()).toBeVisible();
});
