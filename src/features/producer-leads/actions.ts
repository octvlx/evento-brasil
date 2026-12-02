"use server";

import { clientIp } from "@/server/client-ip";
import { db } from "@/server/db";
import { toActionResult, type ActionResult } from "@/server/errors";
import { submitProducerLead } from "@/server/services/producer-leads";
import { readOrganizerOrigin, saveOrganizerOrigin } from "./origin";

/** Guarda a campanha (utm_*) de quem chegou à página Publique seu evento. */
export async function captureOrganizerOriginAction(params: Record<string, string>): Promise<void> {
  await saveOrganizerOrigin(params);
}

/** Formulário "quero vender ingressos aqui" (sem login). O servidor valida tudo. */
export async function submitProducerLeadAction(_prev: ActionResult<{ sent: boolean }> | undefined, form: FormData) {
  const text = (name: string) => {
    const v = form.get(name);
    return typeof v === "string" ? v : undefined;
  };
  return toActionResult(async () =>
    submitProducerLead(
      db,
      {
        name: text("name") ?? "",
        email: text("email") ?? "",
        phone: text("phone"),
        organization: text("organization"),
        city: text("city"),
        eventKind: text("eventKind") as never,
        volume: text("volume") as never,
        message: text("message"),
        // Desmarcado chega como false e o servidor recusa com a mensagem de consentimento.
        consent: (form.get("consent") === "on") as true,
        website: text("website"),
      },
      await clientIp(),
      undefined,
      await readOrganizerOrigin(),
    ),
  );
}
