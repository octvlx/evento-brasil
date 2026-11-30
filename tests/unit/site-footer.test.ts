// O rodapé só avisa "ambiente de desenvolvimento" com o pagamento simulado; em produção
// (Mercado Pago) o aviso dizia a compradores que eventos e pagamentos eram fictícios.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ simulated: true }));
vi.mock("@/server/payments", () => ({ getPaymentAdapter: () => ({ isSimulated: mocks.simulated }) }));
vi.mock("@/features/tracking/ad-tracking", () => ({ ConsentPreferencesButton: () => null }));

import { SiteFooter } from "@/components/site/footer";

const render = () => renderToStaticMarkup(createElement(SiteFooter));

describe("rodapé do site", () => {
  beforeEach(() => {
    mocks.simulated = true;
  });

  it("com pagamento simulado, avisa que é ambiente de desenvolvimento", () => {
    expect(render()).toContain("Ambiente de desenvolvimento");
  });

  it("com pagamento real, não fala em ambiente de desenvolvimento nem em eventos fictícios", () => {
    mocks.simulated = false;
    const html = render();
    expect(html).toContain("© TICKET24.");
    expect(html).not.toContain("Ambiente de desenvolvimento");
    expect(html).not.toContain("fictícios");
  });
});
