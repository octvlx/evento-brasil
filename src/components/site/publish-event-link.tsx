import Link from "next/link";
import type { ReactNode } from "react";
import { PUBLISH_EVENT_INFO_HREF, START_PUBLISHING_HREF } from "@/lib/help-links";
import { BySession } from "./by-session";

/**
 * Botão "Publique seu evento": quem está logado vai direto ao cadastro de organizador; os
 * demais, à página explicativa.
 */
export function PublishEventLink(props: { className?: string; children: ReactNode }) {
  return <BySession signedIn={<Link href={START_PUBLISHING_HREF} {...props} />} signedOut={<Link href={PUBLISH_EVENT_INFO_HREF} {...props} />} />;
}
