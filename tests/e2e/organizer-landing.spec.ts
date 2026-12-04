import { expect, test } from "@playwright/test";
import { login, USERS } from "./helpers";

// O que o organizador precisa saber antes de se cadastrar: prazo de análise, tarifa e
// prazos do Mercado Pago, estorno saindo do saldo dele e a portaria sem internet.
test("página Publique seu evento responde prazo, repasse, estorno e portaria offline", async ({ page }) => {
  await page.goto("/publique-seu-evento");
  await expect(page.getByText(/analisa o cadastro em até 24 horas/)).toBeVisible();
  await expect(page.getByRole("link", { name: "veja a tabela do Mercado Pago" })).toHaveAttribute("href", "https://www.mercadopago.com.br/custos-receber-pagamentos");
  await expect(page.getByRole("heading", { name: "Check-in pelo celular, até sem internet" })).toBeVisible();

  const faq = (q: string) => page.locator("details").filter({ hasText: q });
  await expect(faq("Quanto tempo leva a aprovação?")).toContainText("Até 24 horas");
  await expect(faq("E se eu precisar cancelar o evento?")).toContainText("os estornos saem do saldo dela");
  await expect(faq("Como funciona a entrada no dia?")).toContainText("a leitura continua sem conexão");
});

test("painel do organizador no celular: sem a barra do comprador e taxa com rótulo claro", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, USERS.producer, "/organizador");
  await expect(page.getByText("Taxa de serviço e comissão")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Navegação principal" })).toHaveCount(0);
  await page.goto("/eventos");
  await expect(page.getByRole("navigation", { name: "Navegação principal" })).toBeVisible();
});
