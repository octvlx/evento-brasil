import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { PUBLISH_EVENT_INFO_HREF, START_PUBLISHING_HREF } from "@/lib/help-links";
import { getCurrentUser } from "@/server/auth/current";

type Props = { className?: string; children: ReactNode };

/**
 * Botão "Publique seu evento": quem está logado vai direto ao cadastro de organizador; os
 * demais, à página explicativa. A sessão é dado de runtime: até ela chegar, o Suspense mostra
 * o mesmo botão com o destino de quem não entrou, sem mudar o tamanho.
 */
export function PublishEventLink(props: Props) {
  return (
    <Suspense fallback={<Link href={PUBLISH_EVENT_INFO_HREF} {...props} />}>
      <SessionLink {...props} />
    </Suspense>
  );
}

async function SessionLink(props: Props) {
  const user = await getCurrentUser();
  return <Link href={user ? START_PUBLISHING_HREF : PUBLISH_EVENT_INFO_HREF} {...props} />;
}
