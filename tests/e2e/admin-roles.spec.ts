import { test, expect } from "@playwright/test";
import { login, USERS } from "./helpers";

// T6: admin só de suporte (seed) vê e usa apenas a parte dele do painel.
test("admin de suporte: menu restrito, área de outro papel recusada", async ({ page }) => {
  await login(page, "suporte@demo.eventobrasil.test", "/admin");
  await page.waitForURL(/\/admin$/);
  await expect(page.getByTestId("admin-roles")).toContainText("Suporte");
  const nav = page.getByRole("navigation").filter({ has: page.getByRole("link", { name: "Visão geral" }) });
  await expect(nav.getByRole("link", { name: "Clientes" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Transferências" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Cancelamentos" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Comissões" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Auditoria" })).toHaveCount(0);

  // Endereço digitado à mão: a página recusa e volta para a visão geral com aviso.
  await page.goto("/admin/configuracoes");
  await page.waitForURL(/\/admin\?semPermissao=1/);
  await expect(page.getByRole("alert").filter({ hasText: "Seu papel de administrador não dá acesso" })).toBeVisible();

  await page.goto("/admin/usuarios");
  await expect(page.getByRole("heading", { name: "Clientes" })).toBeVisible();
  // Suporte não gerencia papéis de outros admins.
  await expect(page.getByRole("button", { name: "Papéis" })).toHaveCount(0);
});

test("super admin vê o menu completo e o editor de papéis", async ({ page }) => {
  await login(page, USERS.admin, "/admin/usuarios");
  await page.waitForURL(/\/admin\/usuarios/);
  const nav = page.getByRole("navigation").filter({ has: page.getByRole("link", { name: "Visão geral" }) });
  await expect(nav.getByRole("link", { name: "Comissões" })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Auditoria" })).toBeVisible();
  const support = page.getByRole("listitem").filter({ hasText: "suporte@demo.eventobrasil.test" });
  await expect(support.getByText("Admin: Suporte")).toBeVisible();
  await support.getByRole("button", { name: "Papéis" }).click();
  await expect(support.getByRole("checkbox", { name: /Suporte/ })).toBeChecked();
  await expect(support.getByRole("checkbox", { name: /Financeiro/ })).not.toBeChecked();
});

test("menu do admin começa recolhido em ícones e expande pelo botão", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await login(page, USERS.admin, "/admin/usuarios");
  await page.waitForURL(/\/admin\/usuarios/);
  const toggle = page.getByRole("button", { name: "Expandir menu" });
  const nav = page.getByRole("navigation", { name: "Menu do painel" });
  const link = nav.getByRole("link", { name: "Eventos externos" });
  // Recolhido: faixa de ícones (o nome fica no link para leitores de tela) e o conteúdo ocupa o resto.
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(link).toBeVisible();
  await expect(nav.getByText("Eventos externos")).toHaveClass(/sr-only/);
  const title = await page.getByRole("heading", { level: 1 }).boundingBox();
  expect(title!.x).toBeLessThan(200);
  // Expandido: rótulos e grupos visíveis; o estado continua ao navegar dentro do painel.
  await toggle.click();
  await expect(page.getByRole("button", { name: "Recolher menu" })).toHaveAttribute("aria-expanded", "true");
  await expect(nav.getByText("Moderação")).toBeVisible();
  await link.click();
  await page.waitForURL(/\/admin\/eventos-externos/);
  await expect(link).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("button", { name: "Recolher menu" })).toBeVisible();
});
