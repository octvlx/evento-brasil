import { Suspense } from "react";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/site/auth-shell";
import { Skeleton } from "@/components/ui/primitives";
import { GOOGLE_PENDING_COOKIE, googleIdentitySchema, readGoogleCookie } from "@/server/auth/google";
import { GoogleSignupConsent } from "@/features/auth/verification-panels";
export const metadata: Metadata = { title: "Concluir cadastro", robots: { index: false } };

export default function GoogleConsentPage() {
  return <AuthShell title="Concluir cadastro" subtitle="Confirme seus termos antes de criar a conta."><Suspense fallback={<Skeleton className="h-48" />}><Content /></Suspense></AuthShell>;
}
async function Content() {
  // A validade do cookie usa Date.now(): só na hora do pedido, nunca no prerender
  // (cookies() sozinho não basta, porque a sessão também entra no App Shell).
  await connection();
  const raw = (await cookies()).get(GOOGLE_PENDING_COOKIE)?.value;
  let identity;
  try { identity = googleIdentitySchema.parse(readGoogleCookie("pending", raw)); } catch { redirect("/entrar?googleError=unavailable"); }
  return <GoogleSignupConsent name={identity.name} email={identity.email} />;
}
