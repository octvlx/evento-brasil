"use server";

import { saveOrganizerOrigin } from "./origin";

/** Guarda a campanha (utm_*) de quem chegou à página Publique seu evento. */
export async function captureOrganizerOriginAction(params: Record<string, string>): Promise<void> {
  await saveOrganizerOrigin(params);
}
