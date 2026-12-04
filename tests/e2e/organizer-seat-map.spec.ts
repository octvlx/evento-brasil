import { expect, test, type Page } from "@playwright/test";
import { login, USERS } from "./helpers";

// Editor de lugar marcado: mapa novo vazio, fileira + faixa "do X ao Y", assentos de
// outro tipo do mesmo evento em cinza e confirmação quando o mapa muda a quantidade.

const ymd = (d: Date) => d.toISOString().slice(0, 10);

async function addTicket(page: Page, name: string, kind: string, price: string | null, qty: string) {
  await page.getByRole("button", { name: "Adicionar tipo de ingresso" }).click();
  await page.getByLabel("Nome", { exact: true }).fill(name);
  await page.getByLabel("Tipo", { exact: true }).selectOption({ label: kind });
  if (price) await page.getByLabel("Preço (R$)").fill(price);
  await page.getByLabel("Quantidade").fill(qty);
  await page.getByRole("button", { name: "Salvar ingresso" }).click();
  await expect(page.getByRole("listitem").filter({ hasText: name }).first()).toBeVisible();
}

const ticketRow = (page: Page, name: string) => page.getByRole("listitem").filter({ has: page.getByRole("button", { name: `Duplicar ${name}`, exact: true }) });
/** Capturas para o PR: só com E2E_SHOTS=<pasta>. */
const shot = async (page: Page, file: string) => {
  if (!process.env.E2E_SHOTS) return;
  await page.getByTestId("seat-grid-editor").evaluate((el) => el.scrollIntoView({ block: "center" }));
  await page.getByTestId("seat-grid-editor").screenshot({ path: `${process.env.E2E_SHOTS}/${file}` });
};

test("lugar marcado: faixas por fileira, sem conflito entre tipos e com confirmação de quantidade", async ({ page }) => {
  const day = ymd(new Date(Date.now() + 30 * 86_400_000));
  await login(page, USERS.producer, "/organizador/eventos/novo");
  const next = page.getByRole("button", { name: "Continuar", exact: true });
  await page.getByLabel("Nome do evento").fill(`Teatro com assentos E2E ${Date.now()}`);
  await page.getByLabel("Categoria").selectOption({ label: "Festivais" });
  await next.click();
  await expect(page.getByRole("heading", { name: "Data e localização" })).toBeVisible();
  await page.getByLabel("Início: data").fill(day);
  await page.getByLabel("Início: horário").fill("20:00");
  await page.getByLabel("Término: data").fill(day);
  await page.getByLabel("Término: horário").fill("23:00");
  await page.getByRole("radio", { name: /Online/ }).check();
  await page.getByLabel("Link de acesso").fill("https://exemplo.com/live");
  await next.click();
  await expect(page.getByRole("heading", { name: "Ingressos e preços" })).toBeVisible();

  await addTicket(page, "Gratuito", "Gratuito", null, "10");
  await addTicket(page, "PIX", "Inteira", "10,00", "5");

  // Gratuito: o mapa novo começa vazio (sem o antigo "A, 1 a 10").
  await ticketRow(page, "Gratuito").getByRole("button", { name: "Assentos" }).click();
  let editor = page.getByTestId("seat-grid-editor");
  await expect(editor.getByText("Nenhuma fileira ainda.")).toBeVisible();
  await shot(page, "1-mapa-novo-vazio.png");
  await expect(editor.getByRole("button", { name: "Salvar assentos" })).toBeDisabled();
  await editor.getByRole("button", { name: "Adicionar fileira" }).click();
  await expect(editor.getByLabel("Fileira", { exact: true })).toHaveValue("A");
  await editor.getByLabel("Do assento").fill("1");
  await editor.getByLabel("Ao assento").fill("10");
  await expect(editor.getByRole("button", { name: /^A10: à venda/ })).toBeVisible();
  await editor.getByRole("button", { name: "Salvar assentos" }).click();
  await expect(editor.getByText("Assentos salvos.")).toBeVisible();
  await editor.getByRole("button", { name: "Fechar" }).click();

  // PIX: A1–A10 aparecem em cinza, sem edição; a mesma faixa é recusada.
  await ticketRow(page, "PIX").getByRole("button", { name: "Assentos" }).click();
  editor = page.getByTestId("seat-grid-editor");
  await expect(editor.getByTestId("seats-used-elsewhere")).toContainText("Gratuito: A1 a A10");
  await expect(editor.getByRole("img", { name: "A1: do ingresso Gratuito" })).toBeVisible();
  await expect(editor.getByRole("button", { name: /^A1:/ })).toHaveCount(0);
  await editor.getByRole("button", { name: "Adicionar fileira" }).click();
  await editor.getByLabel("Do assento").fill("6");
  await editor.getByLabel("Ao assento").fill("10");
  await expect(editor.getByTestId("seat-grid-problem")).toContainText("A6 a A10");
  await expect(editor.getByRole("button", { name: "Salvar assentos" })).toBeDisabled();
  await shot(page, "2-conflito-com-outro-tipo.png");

  // Faixa invertida também é explicada antes de salvar.
  await editor.getByLabel("Do assento").fill("20");
  await editor.getByLabel("Ao assento").fill("11");
  await expect(editor.getByTestId("seat-grid-problem")).toContainText('faixa inválida "do 20 ao 11"');

  // "Fileira A, do 11 ao 20": 10 assentos para um ingresso de quantidade 5 → confirmação.
  await editor.getByLabel("Do assento").fill("11");
  await editor.getByLabel("Ao assento").fill("20");
  await expect(editor.getByTestId("seat-grid-problem")).toHaveCount(0);
  const confirm = editor.getByRole("checkbox", { name: "Mudar a quantidade de “PIX” de 5 para 10" });
  await expect(confirm).toBeVisible();
  await expect(editor.getByRole("button", { name: "Salvar assentos" })).toBeDisabled();
  await shot(page, "3-confirmacao-quantidade.png");

  // Segunda faixa na mesma fileira e bloqueios: 5 à venda dispensa a confirmação.
  await editor.getByRole("button", { name: "Faixa", exact: true }).click();
  await editor.getByLabel("Do assento").nth(1).fill("25");
  await editor.getByLabel("Ao assento").nth(1).fill("26");
  for (const label of ["A16", "A17", "A18", "A19", "A20", "A25", "A26"]) await editor.getByRole("button", { name: new RegExp(`^${label}: à venda`) }).click();
  await expect(editor.getByText("12 assentos · 7 bloqueados · 5 à venda")).toBeVisible();
  await expect(confirm).toHaveCount(0);
  await editor.getByRole("button", { name: "Salvar assentos" }).click();
  await expect(editor.getByText("Assentos salvos.")).toBeVisible();

  // Desbloquear dois assentos muda a quantidade para 7: só salva com a confirmação.
  await editor.getByRole("button", { name: "A25: bloqueado" }).click();
  await editor.getByRole("button", { name: "A26: bloqueado" }).click();
  await editor.getByRole("checkbox", { name: "Mudar a quantidade de “PIX” de 5 para 7" }).check();
  await editor.getByRole("button", { name: "Salvar assentos" }).click();
  await expect(editor.getByText("Assentos salvos.")).toBeVisible();
  await shot(page, "4-salvo-com-faixas.png");
  await expect(ticketRow(page, "PIX")).toContainText("total 7");
});
