// Modo de manutenção (src/proxy.ts; docs/manutencao.md). Módulo puro, sem banco nem
// "server-only": o proxy roda antes das rotas e não deve depender do resto do app.
import { createHmac, timingSafeEqual } from "node:crypto";

/** Sempre liberados: dinheiro em trânsito, tarefas agendadas e o acesso da equipe. */
const ALWAYS_OPEN = [
  "/api/webhooks/", // confirmações e estornos do Mercado Pago não podem se perder
  "/api/cron/", // reservas vencidas, fila de e-mails, alertas, monitor de saúde
  "/api/mercadopago/", // retorno do OAuth de quem estava conectando a conta
  "/admin", // painel, para conferir o site durante a manutenção
  "/entrar", // login e verificação em duas etapas da equipe
  "/auth/", // login com o Google
  "/minha-conta/seguranca", // ativação do 2FA, exigida de admins e da portaria
];

/** Portaria: liberada por padrão, para não parar a entrada de um evento em andamento. */
const CHECKIN = ["/check-in"];

export type MaintenanceConfig = { enabled: boolean; allowCheckin: boolean };

export function maintenanceConfig(env: Record<string, string | undefined> = process.env): MaintenanceConfig {
  return {
    enabled: env.MAINTENANCE_MODE === "true",
    allowCheckin: env.MAINTENANCE_ALLOW_CHECKIN !== "false",
  };
}

const matches = (pathname: string, prefix: string) =>
  prefix.endsWith("/") ? pathname.startsWith(prefix) : pathname === prefix || pathname.startsWith(`${prefix}/`);

/** "open": segue normalmente; "page": tela de manutenção; "api": JSON 503. */
export function maintenanceDecision(pathname: string, config: MaintenanceConfig): "open" | "page" | "api" {
  if (!config.enabled) return "open";
  if (ALWAYS_OPEN.some((p) => matches(pathname, p))) return "open";
  if (config.allowCheckin && CHECKIN.some((p) => matches(pathname, p))) return "open";
  return pathname === "/api" || pathname.startsWith("/api/") ? "api" : "page";
}

/**
 * Prévia da equipe: um admin liga em /admin e navega o site inteiro (páginas e APIs)
 * durante a manutenção. O cookie é assinado com AUTH_SECRET e expira sozinho. Com a
 * assinatura válida, o proxy ainda confere no banco que a pessoa segue admin ativo
 * (src/server/maintenance-preview-access.ts): quem perdeu o papel ou foi suspenso perde
 * a prévia na hora, sem esperar o cookie vencer.
 */
export const MAINTENANCE_PREVIEW_COOKIE = "eb_preview";
export const MAINTENANCE_PREVIEW_HOURS = 8;

const previewSignature = (userId: string, expiresAtMs: number, secret: string) =>
  createHmac("sha256", secret).update(`maintenance-preview|${userId}|${expiresAtMs}`).digest("base64url");

/** Valor do cookie: "<userId>.<expira em ms>.<assinatura>". */
export function signMaintenancePreview(userId: string, expiresAt: Date, secret: string): string {
  const exp = expiresAt.getTime();
  return `${userId}.${exp}.${previewSignature(userId, exp, secret)}`;
}

/** Dono do cookie de prévia (assinatura e validade conferidas), ou null. */
export function maintenancePreviewUserId(value: string | undefined, secret: string | undefined, now = new Date()): string | null {
  if (!value || !secret) return null;
  const [userId, expRaw, sig, ...rest] = value.split(".");
  if (!userId || !expRaw || !sig || rest.length > 0 || !/^\d+$/.test(expRaw)) return null;
  const exp = Number(expRaw);
  // Vencido, ou com validade maior que a permitida (não deveria existir).
  if (exp <= now.getTime() || exp > now.getTime() + MAINTENANCE_PREVIEW_HOURS * 3_600_000) return null;
  const expected = Buffer.from(previewSignature(userId, exp, secret));
  const given = Buffer.from(sig);
  return expected.length === given.length && timingSafeEqual(expected, given) ? userId : null;
}

export function verifyMaintenancePreview(value: string | undefined, secret: string | undefined, now = new Date()): boolean {
  return maintenancePreviewUserId(value, secret, now) !== null;
}

/** A prévia só vale para quem ainda é admin da plataforma e está ativo. */
export function previewHolderAllowed(user: { platformRole: string; status: string } | null | undefined): boolean {
  return user?.platformRole === "ADMIN" && user.status === "ACTIVE";
}

export const MAINTENANCE_RETRY_AFTER_SECONDS = 1800;

export const MAINTENANCE_MESSAGE = "O TICKET24 está em manutenção. Voltamos em breve.";

export const maintenanceHtml = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Em manutenção · TICKET24</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px;
    font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    background: #f7f7f8; color: #18181b; }
  main { max-width: 440px; text-align: center; }
  .brand { font-weight: 800; letter-spacing: .04em; font-size: 20px; }
  h1 { font-size: 26px; margin: 28px 0 12px; }
  p { line-height: 1.55; color: #52525b; margin: 0 0 10px; }
  @media (prefers-color-scheme: dark) {
    body { background: #0b0b0d; color: #f4f4f5; }
    p { color: #a1a1aa; }
  }
</style>
</head>
<body>
<main>
  <div class="brand">TICKET24</div>
  <h1>Estamos em manutenção</h1>
  <p>Estamos fazendo melhorias no site e voltamos em breve.</p>
  <p>Seus ingressos e pedidos continuam garantidos. Tente de novo em alguns minutos.</p>
</main>
</body>
</html>
`;
