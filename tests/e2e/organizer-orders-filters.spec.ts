import { expect, test, type Locator } from "@playwright/test";
import { login, USERS } from "./helpers";

// Dados do seed: a Sonora Produções (produtora@) tem compras pagas por PIX da Clara Cliente
// (o reembolso do seed é de outra organização). Outras specs podem criar pedidos, então as checagens valem para cada linha.

/** Cada item da lista satisfaz `check` (e há ao menos um). */
async function everyRow(rows: Locator, check: (row: Locator) => Promise<void>) {
  await expect(rows.first()).toBeVisible();
  for (const row of await rows.all()) await check(row);
}

test("painel: pedidos recentes filtrados pela URL, com busca, status e voltar", async ({ page }) => {
  await login(page, USERS.producer, "/organizador");
  const section = page.locator("section#pedidos");
  const form = page.getByRole("form", { name: "Filtrar pedidos" });
  const rows = section.getByTestId("recent-orders").getByRole("listitem");
  await everyRow(rows, async (row) => expect(row).toContainText(/Pago|Reembols|Em disputa/));

  // Busca pelo código de um pedido: só ele.
  const code = (await rows.first().locator(".font-mono").textContent())!.trim();
  await form.getByLabel("Buscar").fill(code);
  await form.getByRole("button", { name: "Aplicar" }).click();
  await page.waitForURL((u) => u.searchParams.get("busca") === code && u.hash === "#pedidos");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText(code);

  // Busca pelo nome do comprador (parte, sem diferenciar maiúsculas) + forma de pagamento.
  await form.getByLabel("Buscar").fill("clara cliente");
  await form.getByLabel("Pagamento").selectOption({ label: "PIX" });
  await form.getByRole("button", { name: "Aplicar" }).click();
  await page.waitForURL((u) => u.searchParams.get("pagamento") === "pix" && u.searchParams.get("busca") === "clara cliente");
  await everyRow(rows, async (row) => {
    await expect(row).toContainText("Clara Cliente");
    await expect(row).toContainText("PIX");
  });

  // Status pago; o atalho de período mantém os demais filtros.
  await form.getByLabel("Status").selectOption({ label: "Pago" });
  await form.getByRole("button", { name: "Aplicar" }).click();
  await page.waitForURL((u) => u.searchParams.get("status") === "pago");
  await everyRow(rows, async (row) => expect(row).toContainText("Pago"));
  await page.getByRole("navigation", { name: "Períodos rápidos" }).getByRole("link", { name: "30 dias" }).click();
  await page.waitForURL((u) => !!u.searchParams.get("de") && u.searchParams.get("status") === "pago" && u.searchParams.get("pagamento") === "pix");
  await expect(form.getByLabel("Status")).toHaveValue("pago");
  await everyRow(rows, async (row) => expect(row).toContainText("Pago"));

  // Pendente: a compra do seed já foi paga, então nada aparece.
  await form.getByLabel("Status").selectOption({ label: "Pendente" });
  await form.getByRole("button", { name: "Aplicar" }).click();
  await page.waitForURL((u) => u.searchParams.get("status") === "pendente");
  await expect(section.getByText("Nenhum pedido encontrado com esses filtros.")).toBeVisible();

  // Voltar restaura o filtro anterior.
  await page.goBack();
  await page.waitForURL((u) => u.searchParams.get("status") === "pago");
  await expect(form.getByLabel("Status")).toHaveValue("pago");
  // Esta volta é dentro do mesmo documento (o atalho navegou no cliente): sem evento "load".
  await page.goBack();
  await expect(page).toHaveURL((u) => !u.searchParams.get("de") && u.searchParams.get("status") === "pago");
  await expect(form.getByLabel("De")).toHaveValue("");

  // Sem resultados, e "Limpar" volta ao padrão.
  await page.goto("/organizador?busca=nao-existe-xyz#pedidos");
  await expect(section.getByText("Nenhum pedido encontrado com esses filtros.")).toBeVisible();
  await form.getByRole("link", { name: "Limpar" }).click();
  await page.waitForURL((u) => !u.search);
  await expect(rows.first()).toBeVisible();
  await expect(form.getByLabel("Buscar")).toHaveValue("");
});

test("vendas: transações filtradas por evento e pagamento, sem mexer no relatório", async ({ page }) => {
  await login(page, USERS.producer, "/organizador/vendas");
  const section = page.locator("section#transacoes");
  const form = page.getByRole("form", { name: "Filtrar transações" });
  const rows = section.getByTestId("transactions").locator("tbody tr");
  await everyRow(rows, async (row) => expect(row).toBeVisible());

  // Evento e forma de pagamento.
  await form.getByLabel("Evento").selectOption({ label: "Noite de Samba no Terraço" });
  await form.getByLabel("Pagamento").selectOption({ label: "PIX" });
  await form.getByRole("button", { name: "Aplicar" }).click();
  await page.waitForURL((u) => !!u.searchParams.get("tevento") && u.searchParams.get("tpagamento") === "pix" && u.hash === "#transacoes");
  await everyRow(rows, async (row) => {
    await expect(row.locator("td").nth(2)).toHaveText("Noite de Samba no Terraço");
    await expect(row.locator("td").nth(4)).toContainText("PIX");
  });
  const filteredUrl = page.url();

  // O relatório de vendas tem filtros próprios e preserva os das transações.
  const report = page.getByRole("form", { name: "Filtrar relatório de vendas" });
  await expect(report.getByLabel("Evento")).toHaveValue("");
  await page.getByRole("navigation", { name: "Períodos rápidos", exact: true }).getByRole("link", { name: "7 dias" }).click();
  await page.waitForURL((u) => !!u.searchParams.get("de") && u.searchParams.get("tpagamento") === "pix" && !!u.searchParams.get("tevento"));
  await expect(form.getByLabel("Pagamento")).toHaveValue("pix");
  await expect(form.getByLabel("De")).toHaveValue("");
  await expect(report.getByLabel("De")).not.toHaveValue("");

  // Link compartilhado abre com os mesmos filtros; gratuito não tem vendas por PIX.
  await page.goto(filteredUrl);
  await expect(form.getByLabel("Evento")).not.toHaveValue("");
  await form.getByLabel("Pagamento").selectOption({ label: "Gratuito" });
  await form.getByRole("button", { name: "Aplicar" }).click();
  await page.waitForURL((u) => u.searchParams.get("tpagamento") === "gratuito");
  await expect(section.getByText("Nenhum pedido encontrado com esses filtros.")).toBeVisible();

  // Evento de outra organização na URL é ignorado (volta a "Todos os eventos").
  await page.goto("/organizador/vendas?tevento=evento-de-outra-org#transacoes");
  await expect(form.getByLabel("Evento")).toHaveValue("");
  await expect(rows.first()).toBeVisible();
});
