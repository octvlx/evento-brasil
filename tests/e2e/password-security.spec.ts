import { test, expect } from "@playwright/test";
import { acceptSignupTerms } from "./helpers";

const FIRST = "Primeira#E2e2468";
const SECOND = "Segunda#E2e1357";

test("cadastro pede e-mail e senha uma vez só e mostra os requisitos; troca em Minha conta com senha atual e login com a nova", async ({ page }) => {
  const email = `senha-e2e+${Date.now()}@test.local`;
  await page.goto("/registrar");
  await page.getByLabel("Nome", { exact: true }).fill("Pessoa");
  await page.getByLabel("Sobrenome", { exact: true }).fill("Senha Teste");
  await page.getByLabel("E-mail", { exact: true }).fill(email);
  await expect(page.getByLabel(/^Confirmar/)).toHaveCount(0);

  // Lista de requisitos atualiza enquanto digita; o botão de olho mostra a senha.
  const password = page.getByLabel("Senha", { exact: true });
  await password.fill("abc");
  const rules = page.getByRole("list", { name: "Requisitos da senha" });
  await expect(rules.getByText("Uma letra maiúscula")).toContainText("pendente");
  await password.fill(FIRST);
  await expect(rules.getByText("Uma letra maiúscula")).toContainText("atendido");
  await page.getByRole("button", { name: "Mostrar senha" }).first().click();
  await expect(password).toHaveAttribute("type", "text");

  await acceptSignupTerms(page);
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/cadastro.png`, fullPage: true });
  await page.getByRole("button", { name: "Criar conta", exact: true }).click();
  await page.waitForURL(/\/confirmar-email/);
  // Quem errou o e-mail vê o endereço na tela e pode refazer o cadastro.
  await expect(page.getByText(`Confirme o acesso a ${email}`)).toBeVisible();
  await expect(page.getByRole("link", { name: "Criar a conta de novo" })).toHaveAttribute("href", /^\/registrar/);

  await page.goto("/minha-conta");
  const security = page.getByTestId("account-security");
  await expect(security.getByRole("heading", { name: "Segurança da conta" })).toBeVisible();
  await security.getByLabel("Senha atual", { exact: true }).fill("Errada#E2e0000");
  await security.getByLabel("Nova senha", { exact: true }).fill(SECOND);
  await security.getByLabel("Confirmar nova senha", { exact: true }).fill(SECOND);
  await security.getByRole("button", { name: "Alterar senha" }).click();
  await expect(security.getByText("A senha atual está incorreta.")).toBeVisible();

  await security.getByLabel("Senha atual", { exact: true }).fill(FIRST);
  await security.getByLabel("Nova senha", { exact: true }).fill(SECOND);
  await security.getByLabel("Confirmar nova senha", { exact: true }).fill(SECOND);
  await security.getByRole("button", { name: "Alterar senha" }).click();
  await expect(security.getByText("Sua senha foi alterada com sucesso.")).toBeVisible();
  await expect(security.getByLabel("Senha atual", { exact: true })).toHaveValue("");

  // A sessão atual continua; depois de sair, só a nova senha entra.
  await page.reload();
  await expect(page).toHaveURL(/\/minha-conta/);
  await page.getByRole("button", { name: "Sair da conta" }).click();
  await page.goto("/entrar");
  await page.getByLabel("E-mail", { exact: true }).fill(email);
  await page.getByLabel("Senha", { exact: true }).fill(FIRST);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page.getByText("E-mail ou senha incorretos.")).toBeVisible();
  // O formulário de login é reiniciado após a tentativa: preenche de novo.
  await page.getByLabel("E-mail", { exact: true }).fill(email);
  await page.getByLabel("Senha", { exact: true }).fill(SECOND);
  await page.getByRole("button", { name: "Entrar", exact: true }).click();
  await expect(page).not.toHaveURL(/\/entrar/);
});
