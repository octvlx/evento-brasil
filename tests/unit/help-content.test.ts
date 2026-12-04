import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { helpTopics } from "@/content/help";
import { CANCEL_HELP_HREF, HELP_FOR_ORGANIZERS_HREF, MP_FEES_HELP_URL } from "@/lib/help-links";
import { OFFLINE_PACKAGE_TTL_MS } from "@/server/services/checkin";
import { ARREPENDIMENTO_DAYS } from "@/server/services/refunds";

const topics = helpTopics();
/** Âncoras fixas da página (fora do conteúdo) e dos grupos por perfil (HelpCenter). */
const PAGE_ANCHORS = ["contato", "solicitar-cancelamento", "para-compradores", "para-organizadores"];
const question = (id: string) => topics.flatMap((t) => t.questions).find((q) => q.id === id)!;
const text = (id: string) => question(id).answer.join(" ");

describe("Central de ajuda", () => {
  it("âncoras únicas, incluindo as usadas por links do site", () => {
    const ids = [...topics.map((t) => t.id), ...topics.flatMap((t) => t.questions.map((q) => q.id)), ...PAGE_ANCHORS];
    expect(new Set(ids).size).toBe(ids.length);
    for (const anchor of [CANCEL_HELP_HREF.split("#")[1], HELP_FOR_ORGANIZERS_HREF.split("#")[1], "transferencia", "taxas", "organizadores", "recebimento"]) expect(ids).toContain(anchor);
  });

  it("todo tema tem perfil e perguntas com resposta", () => {
    for (const t of topics) {
      expect(["comprador", "organizador"]).toContain(t.audience);
      expect(t.questions.length).toBeGreaterThan(0);
      for (const q of t.questions) expect(q.answer.length).toBeGreaterThan(0);
    }
  });

  it("links internos apontam para páginas ou âncoras que existem; externos só por https", () => {
    const ids = new Set([...topics.flatMap((t) => [t.id, ...t.questions.map((q) => q.id)]), ...PAGE_ANCHORS]);
    for (const link of topics.flatMap((t) => t.questions.flatMap((q) => q.links ?? []))) {
      if (link.href.startsWith("#")) expect(ids.has(link.href.slice(1)), link.href).toBe(true);
      else if (/^[a-z]+:/.test(link.href)) expect(link.href, link.href).toMatch(/^https:\/\//);
      else expect(existsSync(path.join("src/app", link.href.split("#")[0], "page.tsx")), link.href).toBe(true);
    }
  });

  it("perguntas prováveis de cada perfil têm resposta", () => {
    const buyer = ["paguei-e-nao-recebi", "nao-recebi-o-ingresso", "pix-expirou", "como-transferir", "quem-tem-direito", "como-pedir-reembolso", "como-entrar", "qr-recusado", "sem-internet-na-fila", "lugar-marcado", "cupom-de-desconto"];
    const organizer = ["prazo-de-aprovacao", "conectar-mercado-pago", "como-recebo", "comissao", "estorno-saldo", "portaria-offline", "atalho-portaria", "lugar-marcado-organizador", "cupons", "links-de-divulgacao"];
    const audienceOf = (id: string) => topics.find((t) => t.questions.some((q) => q.id === id))?.audience;
    for (const id of buyer) expect(audienceOf(id), id).toBe("comprador");
    for (const id of organizer) expect(audienceOf(id), id).toBe("organizador");
  });

  it("arrependimento segue a regra do sistema", () => {
    expect(text("arrependimento")).toContain(`Até ${ARREPENDIMENTO_DAYS} dias depois do pagamento`);
  });

  it("organizador: 24 h de análise, tarifas do Mercado Pago, estorno do saldo e lista offline do sistema", () => {
    expect(text("prazo-de-aprovacao")).toContain("Até 24 horas");
    expect(question("como-recebo").links?.map((l) => l.href)).toContain(MP_FEES_HELP_URL);
    expect(text("estorno-saldo")).toContain("Do saldo da sua conta do Mercado Pago");
    expect(text("portaria-offline")).toContain(`A lista vale por ${OFFLINE_PACKAGE_TTL_MS / 3_600_000} horas`);
  });

  it("carteira digital não é apresentada como entrada", () => {
    expect(text("como-entrar")).toContain("Na entrada vale o QR que muda");
    expect(text("como-entrar")).not.toMatch(/adicionar o ingresso à Apple Wallet ou ao Google Wallet/);
  });
});
