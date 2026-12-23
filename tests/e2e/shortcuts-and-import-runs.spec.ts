import "dotenv/config";
import { test, expect } from "@playwright/test";
import pg from "pg";
import { login, USERS } from "./helpers";

test("home: \"Quero vender ingressos\" leva à página Publique seu evento", async ({ page }) => {
  await page.goto("/");
  const cta = page.getByRole("link", { name: "Quero vender ingressos" });
  await expect(cta).toHaveAttribute("href", "/publique-seu-evento");
  await cta.click();
  await page.waitForURL(/\/publique-seu-evento$/);
});

test("\"Publique seu evento\": página explicativa sem login, cadastro de organizador com login", async ({ page }) => {
  // Home: botão do topo, "Quero vender ingressos" e rodapé. Página explicativa: só o do rodapé.
  const expectButtons = async (href: string) => {
    for (const path of ["/", "/publique-seu-evento"]) {
      await page.goto(path);
      const footer = page.getByRole("contentinfo").getByRole("link", { name: "Publique seu evento" }).first();
      await expect(footer).toHaveAttribute("href", href);
      if (path !== "/") continue;
      for (const name of ["Publique seu evento", "Quero vender ingressos"]) {
        await expect(page.getByRole("main").getByRole("link", { name })).toHaveAttribute("href", href);
      }
    }
  };
  await expectButtons("/publique-seu-evento");
  await login(page, USERS.customer, "/");
  await expectButtons("/organizador/cadastro");
  await page.getByRole("contentinfo").getByRole("link", { name: "Publique seu evento" }).first().click();
  await page.waitForURL(/\/organizador\/cadastro$/);
});

test("página de organizadores: \"Criar conta grátis\" vira \"Começar a publicar\" para quem está logado", async ({ page }) => {
  const main = page.getByRole("main");
  await page.goto("/publique-seu-evento");
  await expect(main.getByRole("link", { name: "Criar conta grátis" })).toHaveCount(2);
  await login(page, USERS.customer, "/publique-seu-evento");
  await expect(main.getByRole("link", { name: "Criar conta grátis" })).toHaveCount(0);
  const start = main.getByRole("link", { name: "Começar a publicar" });
  await expect(start).toHaveCount(2);
  for (const link of await start.all()) await expect(link).toHaveAttribute("href", "/organizador/cadastro");
  await start.first().click();
  await page.waitForURL(/\/organizador\/cadastro$/);
});

test("painel do organizador: o cartão Eventos abre a lista de eventos", async ({ page }) => {
  await login(page, USERS.producer, "/organizador");
  await page.getByRole("link", { name: /^Eventos\s*\d+/ }).click();
  await page.waitForURL(/\/organizador\/eventos$/);
});

test.describe("últimas importações no admin", () => {
  test.skip(process.env.E2E_ISOLATED !== "1", "Insere importações: só no banco descartável do E2E isolado.");

  test.beforeAll(async () => {
    const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
    await client.connect();
    // Cinco importações, a mais recente com 105 páginas e a mais antiga com 101.
    for (let i = 1; i <= 5; i++) {
      await client.query(
        `INSERT INTO "ExternalImportRun" (id, "sourceId", status, trigger, "startedAt", "finishedAt", "pagesFetched") VALUES ($1, 'extsrc_duoticket', 'SUCCEEDED', 'CRON', $2, $2, $3)`,
        [`run_e2e_${i}_${Date.now().toString(36)}`, new Date(Date.now() + i * 60_000), 100 + i],
      );
    }
    await client.end();
  });

  test("mostra as 3 últimas e o resto em \"Ver mais\"", async ({ page }) => {
    await login(page, USERS.admin, "/admin/eventos-externos");
    await page.waitForURL(/\/admin\/eventos-externos/);
    const section = page.getByRole("region", { name: "Últimas importações" });
    const visible = section.getByRole("list").first();
    await expect(visible.getByRole("listitem")).toHaveCount(3);
    await expect(visible).toContainText("105 páginas");
    await expect(visible).toContainText("103 páginas");
    await expect(section.getByText("101 páginas")).toBeHidden();

    await section.getByText(/^Ver mais \(\d+\)$/).click();
    await expect(section.getByText("101 páginas")).toBeVisible();
    await section.getByText("Ver menos").click();
    await expect(section.getByText("101 páginas")).toBeHidden();
  });
});
