import type { Metadata } from "next";

// Todas as páginas do check-in apontam para o manifest da portaria, então o atalho
// instalado a partir daqui abre o leitor, não a home do site.
export const metadata: Metadata = {
  manifest: "/check-in/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Portaria", statusBarStyle: "black-translucent" },
};

export default function CheckinLayout({ children }: { children: React.ReactNode }) {
  return children;
}
