"use client";

import { useEffect } from "react";
import { captureOrganizerOriginAction } from "./actions";

/** Guarda os utm_* da página de captação de organizadores (vindos de anúncios). */
export function OrganizerOriginCapture() {
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const utms = Object.fromEntries([...params].filter(([k]) => k.startsWith("utm_")));
    if (Object.keys(utms).length) void captureOrganizerOriginAction(utms);
  }, []);
  return null;
}
