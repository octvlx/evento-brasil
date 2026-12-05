import "dotenv/config";
import { test, expect } from "@playwright/test";
import pg from "pg";
import { acceptSignupTerms, confirmEmail, login, totpFor, USERS } from "./helpers";

// Superadmin dá e tira acesso ao painel pelo /admin/usuarios, com o código do autenticador.
const PASSWORD = "AcessoAdmin#E2e1357";
const step = () => Math.floor(Date.now() / 30_000);

test.describe("tornar e remover administrador", () => {
  test.skip(process.env.E2E_ISOLATED !== "1", "Ativa 2FA no admin e cria conta nova: só no banco descartável do E2E isolado.");

  // O 2FA ativado aqui no admin de demonstração não pode vazar para os outros testes.
  test.afterAll(async () => {
    const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    await client.query(
      `UPDATE "User" SET "totpSecretEncrypted" = NULL, "totpEnabledAt" = NULL, "totpLastStep" = NULL, "totpPendingSecretEncrypted" = NULL, "totpPendingAt" = NULL WHERE email = $1`,
      [USERS.admin],
    );
    await client.query(`DELETE FROM "TotpRecoveryCode" WHERE "userId" = (SELECT id FROM "User" WHERE email = $1)`, [USERS.admin]);
    await client.end();
  });

  test("conta nova vira admin de suporte e depois volta a ser conta comum", async ({ page }) => {
    test.setTimeout(120_000);
    const email = `novo-admin+${Date.now()}@test.local`;
    await page.goto("/registrar");
    await page.getByLabel("Nome", { exact: true }).fill("Pessoa");
    await page.getByLabel("Sobrenome", { exact: true }).fill("Nova Admin");
    await page.getByLabel("E-mail", { exact: true }).fill(email);
    await page.getByLabel("Confirmar e-mail", { exact: true }).fill(email);
    await page.getByLabel("Senha", { exact: true }).fill(PASSWORD);
    await page.getByLabel("Confirmar senha", { exact: true }).fill(PASSWORD);
    await acceptSignupTerms(page);
    await page.getByRole("button", { name: "Criar conta", exact: true }).click();
    await page.waitForURL(/\/confirmar-email/);
    await confirmEmail(page, email);

    // Superadmin ativa o 2FA (exigido para dar acesso).
    await page.context().clearCookies();
    await login(page, USERS.admin, "/minha-conta/seguranca");
    await page.getByRole("button", { name: "Ativar verificação em duas etapas" }).click();
    const secret = (await page.getByTestId("totp-secret").textContent())!;
    const enrolledAt = step();
    await page.getByLabel("Código de 6 dígitos").fill(totpFor(secret));
    await page.getByRole("button", { name: "Confirmar e ativar" }).click();
    await page.getByRole("button", { name: "Já guardei os códigos" }).click();

    await page.goto(`/admin/usuarios?q=${encodeURIComponent(email)}`);
    const row = page.getByRole("listitem").filter({ hasText: email });
    await row.getByRole("button", { name: "Tornar administrador" }).click();
    const give = row.getByRole("button", { name: "Dar acesso" });
    await expect(give).toBeDisabled();
    await row.getByRole("checkbox", { name: /Suporte/ }).check();
    // Código errado: recusado, nada muda.
    await row.getByLabel("Seu código do aplicativo autenticador").fill("000000");
    await give.click();
    await expect(row.getByRole("alert")).toBeVisible();
    await row.getByLabel("Seu código do aplicativo autenticador").fill(totpFor(secret, 1));
    await give.click();
    await expect(row.getByText("Admin: Suporte")).toBeVisible();

    // Cada código vale uma vez: espera o próximo passo de 30 s para usar outro.
    await expect.poll(step, { timeout: 35_000, intervals: [1_000] }).toBeGreaterThan(enrolledAt);
    await row.getByRole("button", { name: "Remover acesso de admin" }).click();
    await row.getByLabel("Seu código do aplicativo autenticador").fill(totpFor(secret, 1));
    await row.getByRole("button", { name: "Remover acesso" }).click();
    await expect(row.getByText(/Admin:/)).toHaveCount(0);
    await expect(row.getByRole("button", { name: "Tornar administrador" })).toBeVisible();

    // Auditoria registra as duas decisões.
    await page.goto("/admin/auditoria");
    await expect(page.getByText("admin.access_granted").first()).toBeVisible();
    await expect(page.getByText("admin.access_revoked").first()).toBeVisible();
  });
});
