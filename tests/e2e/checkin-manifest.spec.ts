import { expect, test } from "@playwright/test";
import { login, USERS } from "./helpers";

// O atalho instalado a partir do check-in abre o leitor (manifest próprio), e o resto
// do site continua com o manifest que abre a home.
test("check-in tem manifest próprio da portaria", async ({ page, request }) => {
  const res = await request.get("/check-in/manifest.webmanifest");
  expect(res.ok()).toBe(true);
  expect(res.headers()["content-type"]).toContain("application/manifest+json");
  const manifest = await res.json();
  expect(manifest).toMatchObject({ id: "/check-in", start_url: "/check-in", scope: "/check-in", short_name: "Portaria", display: "standalone" });

  await login(page, USERS.producer, "/check-in");
  await expect(page.getByRole("heading", { name: "Check-in" })).toBeVisible();
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(1);
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/check-in/manifest.webmanifest");
  await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute("content", "Portaria");

  await page.goto("/");
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/manifest.webmanifest");
});
