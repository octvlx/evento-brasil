// Pedido de aceite da versão vigente dos Termos para organizadores (seção 12 dos termos).
// Some quando alguém com `org:manage` aceita em nome da organização.
import Link from "next/link";
import { db } from "@/server/db";
import type { OrganizationStatus } from "@/generated/prisma/client";
import { pendingOrganizerTerms } from "@/server/services/terms";
import { OrganizerTermsForm } from "./organizer-terms-form";

export async function OrganizerTermsNotice({ org, canAccept }: { org: { id: string; name: string; status: OrganizationStatus }; canAccept: boolean }) {
  // Suspensa: `org:manage` fica bloqueado e nada é publicado; o pedido volta com a reativação.
  if (org.status === "SUSPENDED") return null;
  const version = await pendingOrganizerTerms(db, org.id);
  if (!version) return null;
  const href = version.documentPath ?? "/termos-organizador";
  return (
    <section aria-labelledby="organizer-terms-title" className="mb-6 space-y-3 rounded-2xl border border-warning/40 bg-warning-soft p-5 text-sm">
      <h2 id="organizer-terms-title" className="font-display text-base font-bold">
        Termos para organizadores: aceite a versão {version.version}
      </h2>
      <p>
        {org.name} ainda não aceitou a versão atual. Até o aceite, não é possível publicar eventos. Vendas em andamento, portaria, reembolsos e seus dados continuam
        funcionando normalmente.
      </p>
      {canAccept ? (
        // `key`: versão ou organização diferente começa com a caixa desmarcada.
        <OrganizerTermsForm key={`${org.id}:${version.id}`} organizationId={org.id} organizationName={org.name} termsVersionId={version.id} href={href} />
      ) : (
        <p>
          Só o dono ou um administrador da organização pode aceitar.{" "}
          <Link href={href} target="_blank" className="font-semibold text-secondary underline">
            Ler os termos
          </Link>
        </p>
      )}
    </section>
  );
}
