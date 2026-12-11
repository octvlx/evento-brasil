import "server-only";
import { env } from "@/server/env";
import { PlatformAdTracking } from "./ad-tracking";

/** Meta Pixel da TICKET24 nas páginas de divulgação; sem META_PIXEL_ID, nada aparece. */
export function PlatformPixel() {
  const pixelId = env().META_PIXEL_ID;
  return pixelId ? <PlatformAdTracking pixelId={pixelId} /> : null;
}
