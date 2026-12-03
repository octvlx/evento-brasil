import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

// Cabeçalhos de segurança (docs/production-readiness.md). A CSP é sem nonce: nonce
// exigiria renderização dinâmica em todas as páginas e é incompatível com o
// pré-render parcial (cacheComponents/partialPrefetching) — ver o guia de CSP do
// Next 16. 'unsafe-inline' cobre os scripts inline do próprio Next; 'unsafe-eval' só no
// dev (React Refresh). Terceiros: só a medição de anúncios do organizador (Meta Pixel,
// Google Analytics/Ads), carregada pelo navegador apenas com o aceite do comprador
// (src/features/tracking/ad-tracking.tsx) e nunca liberada nas áreas com login
// (RESTRICTED_CSP_SOURCES).
const AD_SCRIPTS = "https://connect.facebook.net https://www.googletagmanager.com";
const AD_CONNECT =
  "https://www.facebook.com https://connect.facebook.net https://www.googletagmanager.com https://*.google-analytics.com https://*.analytics.google.com https://www.google.com https://googleads.g.doubleclick.net https://*.g.doubleclick.net";
const AD_FRAMES = "https://www.googletagmanager.com https://td.doubleclick.net";
/** CSP do site; `ads` libera as origens da medição de anúncios do organizador. */
function buildContentSecurityPolicy(ads: boolean) {
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}${ads ? ` ${AD_SCRIPTS}` : ""}`,
    "style-src 'self' 'unsafe-inline'",
    // Imagens de evento podem vir do armazenamento de objetos (https); QR do PIX é data:.
    "img-src 'self' data: blob: https:",
    "font-src 'self'",
    `connect-src 'self'${ads ? ` ${AD_CONNECT}` : ""}`,
    // Google Ads usa um iframe de medição; nenhum outro iframe é permitido.
    `frame-src ${ads ? AD_FRAMES : "'none'"}`,
    "media-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    // "Conectar Mercado Pago" é um formulário que redireciona para a autorização OAuth.
    "form-action 'self' https://auth.mercadopago.com.br https://auth.mercadopago.com",
    "frame-ancestors 'none'",
    ...(isDev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

/** CSP das páginas públicas: as do evento, do pagamento e do pedido podem medir anúncios. */
export const contentSecurityPolicy = buildContentSecurityPolicy(true);
/** CSP das áreas com login, ingressos (QR) e senha: sem nenhum script de terceiros. */
export const restrictedContentSecurityPolicy = buildContentSecurityPolicy(false);

/**
 * Áreas que nunca carregam medição de anúncios. A CSP vale para o documento: ao entrar
 * nelas com a página carregada do zero (o caso comum: link, favorito, redirecionamento de
 * login) não há como carregar script de terceiros. Por isso a regra é o contrário (CSP
 * restrita aqui, e não liberada só nas páginas medidas): numa navegação sem recarregar a
 * CSP não muda, e liberar só no evento bloquearia o pixel de quem chega pela home.
 */
export const RESTRICTED_CSP_SOURCES = [
  "/admin/:path*",
  "/organizador/:path*",
  "/check-in/:path*",
  "/minha-conta/:path*",
  "/meus-ingressos/:path*",
  "/meus-pedidos/:path*",
  "/ingressos/:path*",
  "/transferencia/:path*",
  "/convite/:path*",
  "/auth/:path*",
  "/entrar/:path*",
  "/registrar/:path*",
  "/esqueci-minha-senha/:path*",
  "/redefinir-senha/:path*",
] as const;

export const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  // Câmera só para o leitor de QR do check-in (mesma origem); o resto desligado.
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(self), payment=(), usb=(), browsing-topics=()" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  // HSTS só fora do dev: em produção o site é servido apenas por HTTPS.
  ...(isDev ? [] : [{ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" }]),
];

/**
 * Capas no armazenamento de objetos (OBJECT_STORAGE_PUBLIC_URL): passam pelo otimizador de
 * imagens (srcset em WebP/AVIF, no tamanho da tela) em vez de ir do jeito que foram enviadas,
 * até 5 MB (M2 da auditoria de desempenho). Só esse endereço: o otimizador não abre para
 * qualquer host. Lido no build; sem a variável, as capas continuam sem otimização.
 */
function coverImageBase() {
  const raw = process.env.OBJECT_STORAGE_PUBLIC_URL?.replace(/\/$/, "");
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}
const coverBase = coverImageBase();

const nextConfig: NextConfig = {
  // Lido pelo EventCover (servidor e navegador) para decidir quais capas otimizar.
  env: { COVER_IMAGE_BASE: coverBase ? coverBase.href.replace(/\/$/, "") : "" },
  images: {
    remotePatterns: coverBase ? [{ protocol: "https", hostname: coverBase.hostname, pathname: `${coverBase.pathname.replace(/\/$/, "")}/**` }] : [],
  },
  // Pasta .next/standalone para a imagem Docker (Dockerfile, docs/deploy-cloud-run.md).
  // Só no build do container: no Windows o standalone pode exigir symlinks, e a
  // Vercel não precisa dele.
  ...(process.env.NEXT_STANDALONE === "1" ? { output: "standalone" as const } : {}),
  // Túneis de desenvolvimento: os rápidos da Cloudflare mudam de nome a cada execução e o
  // domínio fixo gratuito do ngrok fica em *.ngrok-free.dev; o coringa cobre todos.
  // Só o hostname é comparado (sem esquema nem porta); localhost já é permitido por padrão.
  allowedDevOrigins: ["*.trycloudflare.com", "*.ngrok-free.dev"],
  // Authorization codes/state must not appear in Next's default dev request logs.
  logging: { incomingRequests: { ignore: [/\/api\/mercadopago\/callback(?:[?]|$)/] } },
  // A suíte isolada não compartilha cache nem lock com o dev do usuário.
  distDir: process.env.E2E_ISOLATED === "1" ? ".next/e2e" : ".next",
  typescript: process.env.E2E_ISOLATED === "1" ? { tsconfigPath: ".next/tsconfig.e2e.json" } : undefined,
  async headers() {
    // A última regra que casa define o cabeçalho (guia de headers do Next): a CSP restrita
    // substitui a geral nas áreas listadas; os demais cabeçalhos ficam os mesmos.
    return [
      { source: "/:path*", headers: securityHeaders },
      ...RESTRICTED_CSP_SOURCES.map((source) => ({ source, headers: [{ key: "Content-Security-Policy", value: restrictedContentSecurityPolicy }] })),
    ];
  },
  // .data/ guarda dados locais de desenvolvimento (e-mails do provedor "console",
  // uploads locais): nunca vai para o pacote do servidor. Sem isto o rastreamento lia a
  // pasta inteira (e-mails com endereços reais de teste) e quebrava o build no Windows
  // quando algum arquivo estava travado.
  outputFileTracingExcludes: { "/*": [".data/**/*"] },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
