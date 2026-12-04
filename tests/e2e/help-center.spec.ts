import { expect, test, type Page } from "@playwright/test";
import { login, USERS } from "./helpers";

// Navegação da Central de ajuda (/ajuda) como comprador e como organizador: perfis,
// busca, links diretos para perguntas, atalhos e links cruzados sem caminho quebrado.

const answer = (page: Page, id: string) => page.locator(`details#${id}`);
const search = (page: Page) => page.getByRole("searchbox", { name: "Buscar na Central de ajuda" });

test("comprador: perfil, busca por PIX e QR, link direto e busca sem resultado", async ({ page }) => {
  await page.goto("/ajuda");
  await expect(page.getByRole("heading", { level: 1, name: "Central de ajuda" })).toBeVisible();
  const profiles = page.getByRole("navigation", { name: "Perfis" });
  await profiles.getByRole("link", { name: /Para quem compra ingressos/ }).click();
  await expect(page).toHaveURL(/\/ajuda#para-compradores$/);
  await expect(page.getByRole("main").getByRole("heading", { level: 2, name: "Para quem compra ingressos", exact: true })).toBeVisible();
  // Atalhos do comprador e temas do grupo.
  await expect(page.getByRole("navigation", { name: "Atalhos: compradores" }).getByRole("link", { name: /Meus ingressos/ })).toHaveAttribute("href", "/meus-ingressos");
  const buyerTopics = page.getByRole("navigation", { name: "Temas: compradores" });
  await expect(buyerTopics.getByRole("link")).toHaveCount(7);

  // Busca sem acento acha a resposta e mostra o perfil e o tema.
  await search(page).fill("pix expirou");
  const results = page.getByRole("region", { name: "Resultados da busca" });
  await expect(results).toContainText("Compradores · Comprar ingressos");
  await expect(answer(page, "pix-expirou")).toHaveAttribute("open", "");
  await expect(answer(page, "pix-expirou")).toContainText("nada é cobrado");
  // O "→" leva à pergunta relacionada, já aberta.
  await answer(page, "pix-expirou").getByRole("link", { name: /O meu pedido expirou/ }).click();
  await expect(page).toHaveURL(/#pedido-expirou$/);
  // A pergunta não estava entre os resultados: a busca é limpa e a resposta aparece aberta.
  await expect(search(page)).toHaveValue("");
  await expect(answer(page, "pedido-expirou")).toHaveAttribute("open", "");
  await expect(answer(page, "pedido-expirou")).toBeInViewport();

  // Sem resultado: não é beco sem saída.
  await search(page).fill("xyzw sem resposta");
  await expect(results).toContainText("Nenhuma pergunta encontrada.");
  await expect(results.getByRole("link", { name: "fale com a gente" })).toHaveAttribute("href", "#contato");
  await results.getByRole("button", { name: "veja todos os temas" }).click();
  await expect(search(page)).toHaveValue("");
  await expect(buyerTopics).toBeVisible();

  // Link direto para uma pergunta abre a resposta.
  await page.goto("/ajuda#qr-recusado");
  await expect(answer(page, "qr-recusado")).toHaveAttribute("open", "");
  await expect(answer(page, "qr-recusado")).toContainText("foi transferido");
  // A carteira digital não substitui o QR que muda.
  await page.getByText("Como eu entro no evento?").click();
  await expect(answer(page, "como-entrar")).toContainText("Na entrada vale o QR que muda");
});

test("organizador: perfil, Mercado Pago, estorno, portaria offline e links cruzados", async ({ page }) => {
  await page.goto("/ajuda");
  await page.getByRole("navigation", { name: "Perfis" }).getByRole("link", { name: /Para organizadores/ }).click();
  await expect(page).toHaveURL(/\/ajuda#para-organizadores$/);
  await expect(page.getByRole("main").getByRole("heading", { level: 2, name: "Para organizadores", exact: true })).toBeVisible();
  const topics = page.getByRole("navigation", { name: "Temas: organizadores" });
  for (const t of ["Começar a vender", "Recebimento, tarifas e estornos", "Portaria e check-in", "Ingressos, cupons e divulgação"]) await expect(topics.getByRole("link", { name: new RegExp(t) })).toBeVisible();

  // Busca por repasse fica no perfil do organizador.
  await search(page).fill("repasse");
  await expect(page.getByRole("region", { name: "Resultados da busca" })).toContainText("Organizadores · Recebimento, tarifas e estornos");
  await search(page).fill("");

  await page.goto("/ajuda#prazo-de-aprovacao");
  await expect(answer(page, "prazo-de-aprovacao")).toContainText("Até 24 horas");

  await page.goto("/ajuda#como-recebo");
  const mp = answer(page, "como-recebo").getByRole("link", { name: /Tarifas e prazos do Mercado Pago/ });
  await expect(mp).toHaveAttribute("href", "https://www.mercadopago.com.br/ajuda/33399");
  await expect(mp).toHaveAttribute("target", "_blank");

  await page.goto("/ajuda#estorno-saldo");
  await expect(answer(page, "estorno-saldo")).toContainText("Do saldo da sua conta do Mercado Pago");

  await page.goto("/ajuda#portaria-offline");
  await expect(answer(page, "portaria-offline")).toContainText("Baixar lista para uso offline");
  await page.getByText("Como coloco a Portaria na tela inicial do celular?").click();
  await expect(answer(page, "atalho-portaria")).toContainText("Adicionar à tela inicial");

  for (const id of ["lugar-marcado-organizador", "cupons", "links-de-divulgacao", "conectar-mercado-pago"]) await expect(answer(page, id)).toBeAttached();

  // Ajuda → Publique seu evento (comissões) → de volta à ajuda dos organizadores.
  await page.goto("/ajuda#comissao");
  await answer(page, "comissao").getByRole("link", { name: /Ver comissões e taxas/ }).click();
  await expect(page).toHaveURL(/\/publique-seu-evento#taxas$/);
  await expect(page.getByRole("heading", { name: "Comissões e taxas" })).toBeVisible();
  await page.getByRole("link", { name: "Central de ajuda para organizadores" }).click();
  await expect(page).toHaveURL(/\/ajuda#para-organizadores$/);

  // Rodapé.
  await expect(page.getByRole("contentinfo").getByRole("link", { name: "Ajuda para organizadores" })).toHaveAttribute("href", "/ajuda#para-organizadores");
});

test("organizador logado: atalhos levam ao painel e ao check-in", async ({ page }) => {
  await login(page, USERS.producer, "/ajuda#para-organizadores");
  const shortcuts = page.getByRole("navigation", { name: "Atalhos: organizadores" });
  await shortcuts.getByRole("link", { name: /Painel do organizador/ }).click();
  await expect(page).toHaveURL(/\/organizador$/);
  await page.goto("/ajuda#para-organizadores");
  await page.getByRole("navigation", { name: "Atalhos: organizadores" }).getByRole("link", { name: /Check-in/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Check-in" })).toBeVisible();
});

test("nenhum link da central está quebrado", async ({ page }) => {
  await page.goto("/ajuda");
  const main = page.getByRole("main");
  const hrefs = [...new Set(await main.locator("a[href]").evaluateAll((as) => as.map((a) => a.getAttribute("href")!)))];
  expect(hrefs.length).toBeGreaterThan(20);
  for (const href of hrefs) {
    if (href.startsWith("mailto:") || href.startsWith("https://")) continue;
    if (href.startsWith("#")) {
      await expect(page.locator(`[id="${href.slice(1)}"]`), href).toHaveCount(1);
      continue;
    }
    // Páginas que pedem login redirecionam para /entrar: o que não pode é 404 ou erro.
    const res = await page.request.get(href, { maxRedirects: 0 });
    expect(res.status(), href).toBeLessThan(400);
  }
});
