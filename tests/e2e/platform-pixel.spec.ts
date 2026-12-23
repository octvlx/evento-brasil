import { test, expect, type Page } from "@playwright/test";

// Meta Pixel da TICKET24 nas páginas de divulgação. Só roda com META_PIXEL_ID no ambiente do
// servidor de teste (ex.: META_PIXEL_ID=123456789012345 npm run test:e2e:isolated). O script
// do Meta nunca é baixado: a rota devolve um substituto que só registra as chamadas.
const PIXEL = process.env.META_PIXEL_ID;

async function stubMeta(page: Page) {
  const requested: string[] = [];
  await page.route("https://connect.facebook.net/**", (route) => {
    requested.push(route.request().url());
    return route.fulfill({
      contentType: "application/javascript",
      body: "(function(){var f=window.fbq;window.__fbCalls=(f.queue||[]).slice();f.queue=[];f.callMethod=function(){window.__fbCalls.push([].slice.call(arguments))};})();",
    });
  });
  return requested;
}

test.describe("Meta Pixel da TICKET24", () => {
  test.skip(!PIXEL, "Defina META_PIXEL_ID para testar o Pixel da plataforma.");

  test("só carrega com o aceite; URL sem parâmetros estranhos; eventos só para o pixel da TICKET24", async ({ page }) => {
    const requested = await stubMeta(page);
    await page.goto("/publique-seu-evento?utm_source=instagram&fbclid=AbC_123&ref=xyz");
    const banner = page.getByTestId("consent-banner");
    await expect(banner).toContainText("A TICKET24 usa o Meta Pixel");
    expect(requested).toEqual([]);

    await banner.getByRole("button", { name: "Aceitar" }).click();
    await expect(banner).toBeHidden();
    await expect.poll(() => page.evaluate(() => (window as unknown as { __fbCalls?: unknown[][] }).__fbCalls ?? [])).toEqual(
      expect.arrayContaining([
        ["set", "autoConfig", false, PIXEL],
        ["init", PIXEL],
        ["trackSingle", PIXEL, "PageView"],
      ]),
    );
    const url = new URL(page.url());
    expect([...url.searchParams.keys()].sort()).toEqual(["fbclid", "utm_source"]);

    // A escolha vale para a home também, sem perguntar de novo.
    await page.goto("/");
    await expect(page.getByTestId("consent-banner")).toHaveCount(0);
    await expect.poll(() => requested.length).toBeGreaterThan(1);
  });

  test("recusado: nenhum script do Meta", async ({ page }) => {
    const requested = await stubMeta(page);
    await page.goto("/");
    await page.getByTestId("consent-banner").getByRole("button", { name: "Recusar" }).click();
    await page.goto("/publique-seu-evento");
    await expect(page.getByTestId("consent-banner")).toHaveCount(0);
    await page.waitForLoadState("networkidle");
    expect(requested).toEqual([]);
  });
});

test("celular: o aviso de cookies é baixo e não cobre a oferta nem o cadastro", async ({ page }) => {
  test.skip(!PIXEL, "Defina META_PIXEL_ID para testar o Pixel da plataforma.");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/publique-seu-evento");
  const banner = await page.getByTestId("consent-banner").boundingBox();
  const signUp = await page.getByRole("main").getByRole("link", { name: "Criar conta grátis" }).first().boundingBox();
  expect(banner && signUp && signUp.y + signUp.height <= banner.y).toBe(true);
  expect(banner!.height).toBeLessThan(140);
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/m-cookies.png` });
});
