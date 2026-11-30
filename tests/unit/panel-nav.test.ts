import { describe, expect, it } from "vitest";
import { isPanelItemActive } from "@/components/site/panel-nav";

describe("menu dos painéis", () => {
  it("a raiz só fica ativa na própria página", () => {
    expect(isPanelItemActive("/organizador", "/organizador", "/organizador")).toBe(true);
    expect(isPanelItemActive("/organizador", "/organizador", "/organizador/eventos")).toBe(false);
  });

  it("os outros itens ficam ativos também nas subpáginas, sem confundir prefixos", () => {
    expect(isPanelItemActive("/organizador/eventos", "/organizador", "/organizador/eventos/abc/editar")).toBe(true);
    expect(isPanelItemActive("/admin/eventos", "/admin", "/admin/eventos-externos")).toBe(false);
    expect(isPanelItemActive("/admin/eventos-externos", "/admin", "/admin/eventos-externos")).toBe(true);
  });
});
