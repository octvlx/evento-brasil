// Manifest só do leitor de check-in: "Adicionar à tela inicial" a partir de /check-in
// instala um app da portaria que abre direto na lista de eventos e fica dentro de
// /check-in/ (o manifest do site, src/app/manifest.ts, abre a home). O id próprio deixa
// os dois atalhos convivendo no mesmo celular.
import type { MetadataRoute } from "next";
import { BRAND, BRAND_COLORS } from "@/lib/brand";

const CHECKIN_APP_NAME = `${BRAND.name} Portaria`;

function checkinManifest(): MetadataRoute.Manifest {
  return {
    id: "/check-in",
    name: CHECKIN_APP_NAME,
    short_name: "Portaria",
    description: `Leitor de ingressos do ${BRAND.name} para a equipe de entrada do evento.`,
    lang: "pt-BR",
    start_url: "/check-in",
    scope: "/check-in",
    display: "standalone",
    orientation: "portrait",
    background_color: BRAND_COLORS.night,
    theme_color: BRAND_COLORS.night,
    icons: [
      { src: "/icons/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
      { src: "/icons/icon-maskable.svg", sizes: "any", type: "image/svg+xml", purpose: "maskable" },
      { src: "/apple-icon.png", sizes: "180x180", type: "image/png", purpose: "any" },
    ],
  };
}

export function GET() {
  return Response.json(checkinManifest(), {
    headers: { "Content-Type": "application/manifest+json; charset=utf-8" },
  });
}
