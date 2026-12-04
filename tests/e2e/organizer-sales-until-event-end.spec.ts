import { expect, test } from "@playwright/test";
import { login, USERS } from "./helpers";

// Atalho "Até o fim do evento" no campo "Fim das vendas": no passo 3 do
// assistente, no tipo de ingresso e no formulário de edição do evento.

const ymd = (d: Date) => d.toISOString().slice(0, 10);

test("'Até o fim do evento' copia o término do evento no assistente e no tipo de ingresso", async ({ page }) => {
  const start = new Date(Date.now() + 30 * 86_400_000);
  const day = ymd(start);
  const nextDay = ymd(new Date(start.getTime() + 86_400_000));
  await login(page, USERS.producer, "/organizador/eventos/novo");
  const next = page.getByRole("button", { name: "Continuar", exact: true });
  await page.getByLabel("Nome do evento").fill(`Vendas até o fim E2E ${Date.now()}`);
  await page.getByLabel("Categoria").selectOption({ label: "Festivais" });
  await next.click();

  // Término no dia seguinte, de madrugada, para o atalho copiar data e horário.
  await expect(page.getByRole("heading", { name: "Data e localização" })).toBeVisible();
  await page.getByLabel("Início: data").fill(day);
  await page.getByLabel("Início: horário").fill("20:00");
  await page.getByLabel("Término: data").fill(nextDay);
  await page.getByLabel("Término: horário").fill("02:30");
  await page.getByRole("radio", { name: /Online/ }).check();
  await page.getByLabel("Link de acesso").fill("https://exemplo.com/live");
  await next.click();

  // Passo 3: campo do evento.
  await expect(page.getByRole("heading", { name: "Ingressos e preços" })).toBeVisible();
  await page.locator("#ew-salesEndLocal-until-end").click();
  await expect(page.getByLabel("Fim das vendas: data")).toHaveValue(nextDay);
  await expect(page.getByLabel("Fim das vendas: horário")).toHaveValue("02:30");

  // Tipo de ingresso: o mesmo atalho; ao salvar e reabrir, o horário continua no fuso do evento.
  await page.getByRole("button", { name: "Adicionar tipo de ingresso" }).click();
  await page.getByLabel("Nome", { exact: true }).fill("Inteira");
  await page.getByLabel("Preço (R$)").fill("50,00");
  await page.getByLabel("Quantidade").fill("100");
  await page.locator("#tt-e-until-end").click();
  await expect(page.locator("#tt-e")).toHaveValue(`${nextDay}T02:30`);
  await page.getByRole("button", { name: "Salvar ingresso" }).click();
  await expect(page.getByText(/você recebe ≈/).first()).toBeVisible();
  await page.getByRole("listitem").filter({ hasText: "Inteira" }).getByRole("button", { name: "Editar" }).click();
  await expect(page.locator("#tt-e")).toHaveValue(`${nextDay}T02:30`);
});

test("sem término do evento o atalho fica desabilitado e explica por quê", async ({ page }) => {
  await login(page, USERS.producer, "/organizador/eventos");
  await page.getByRole("row", { name: /Festival Litoral Sonoro/ }).getByRole("link", { name: "Gerenciar" }).click();
  await expect(page.getByRole("heading", { name: "Dados do evento" })).toBeVisible();

  const shortcut = page.locator("#salesEndLocal-until-end");
  const ends = page.locator("#endsAtLocal");
  const original = await ends.inputValue();
  await ends.fill("");
  await expect(shortcut).toBeDisabled();
  await expect(page.getByText("Preencha o término do evento para usar este atalho.")).toBeVisible();
  await expect(shortcut).toHaveAccessibleDescription("Preencha o término do evento para usar este atalho.");

  await ends.fill(original);
  await expect(shortcut).toBeEnabled();
  await shortcut.click();
  await expect(page.locator("#salesEndLocal")).toHaveValue(original);
});
