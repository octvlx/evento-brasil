import { expect, test } from "@playwright/test";
import { login, USERS } from "./helpers";

// O que o organizador precisa saber antes de se cadastrar: prazo de análise, tarifa e
// prazos do Mercado Pago, estorno saindo do saldo dele e a portaria sem internet.
test("página Publique seu evento responde prazo, repasse, estorno e portaria offline", async ({ page }) => {
  await page.goto("/publique-seu-evento");
  await expect(page.getByText(/analisa o cadastro em até 24 horas/)).toBeVisible();
  await expect(page.getByRole("link", { name: "veja a tabela do Mercado Pago" })).toHaveAttribute("href", "https://www.mercadopago.com.br/ajuda/33399");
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

test("botão flutuante do WhatsApp abre a conversa comercial e não cobre a barra do celular", async ({ page }) => {
  await page.goto("/publique-seu-evento");
  const button = page.getByRole("link", { name: "Falar com a TICKET24 no WhatsApp" });
  await expect(button).toBeVisible();
  await expect(button).toHaveAttribute("href", /^https:\/\/wa\.me\/5516992875413\?text=Ol%C3%A1!%20Vim%20pelo%20site%20da%20TICKET24/);
  await expect(button).toHaveAttribute("target", "_blank");
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/whatsapp-desktop.png` });

  await page.setViewportSize({ width: 390, height: 844 });
  const nav = page.getByRole("navigation", { name: "Navegação principal" });
  await expect(nav).toBeVisible();
  const [b, n] = [await button.boundingBox(), await nav.boundingBox()];
  expect(b && n && b.y + b.height <= n.y).toBe(true);
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/whatsapp-mobile.png` });
});

test("seção \"Quer vender ingressos aqui?\" leva ao WhatsApp, sem formulário", async ({ page }) => {
  await page.goto("/publique-seu-evento#quero-vender");
  const section = page.locator("#quero-vender");
  await expect(section.locator("form")).toHaveCount(0);
  const button = section.getByRole("link", { name: "Chamar no WhatsApp" });
  await expect(button).toBeVisible();
  await expect(button).toHaveAttribute("href", /^https:\/\/wa\.me\/5516992875413\?text=/);
  await expect(button).toHaveAttribute("target", "_blank");
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/contato-desktop.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  await section.scrollIntoViewIfNeeded();
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/contato-mobile.png` });
});

test("chamada final: \"Criar conta\" fica acima de \"Começar a publicar\" e segue para o cadastro de organizador", async ({ page }) => {
  await page.goto("/publique-seu-evento");
  const section = page.locator("section").filter({ has: page.getByRole("heading", { name: "Pronto para publicar?" }) });
  const signUp = section.getByRole("link", { name: "Criar conta" });
  const start = section.getByRole("link", { name: "Começar a publicar" });
  await start.scrollIntoViewIfNeeded();
  const [a, b] = [await signUp.boundingBox(), await start.boundingBox()];
  expect(a && b && a.y + a.height <= b.y).toBe(true);
  if (process.env.SHOT_DIR) await section.screenshot({ path: `${process.env.SHOT_DIR}/final-desktop.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  if (process.env.SHOT_DIR) await section.screenshot({ path: `${process.env.SHOT_DIR}/final-mobile.png` });
  await signUp.click();
  await expect(page).toHaveURL(/\/registrar\?next=%2Forganizador%2Fcadastro$/);
  await expect(page.getByRole("heading", { name: "Criar conta" })).toBeVisible();
});
