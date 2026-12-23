"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/primitives";
import { acceptOrganizerTermsAction } from "./actions";

export function OrganizerTermsForm({ organizationId, organizationName, termsVersionId, href }: { organizationId: string; organizationName: string; termsVersionId: string; href: string }) {
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  return (
    <div className="space-y-3">
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-0.5 size-4" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
        <span>
          Li e aceito os{" "}
          <Link href={href} target="_blank" className="text-secondary underline">
            Termos para organizadores
          </Link>{" "}
          em nome de {organizationName} e declaro ter poderes para isso.
        </span>
      </label>
      <Button
        type="button"
        size="sm"
        disabled={!checked || pending}
        onClick={() =>
          start(async () => {
            setError(null);
            try {
              const r = await acceptOrganizerTermsAction(organizationId, termsVersionId);
              if (!r.ok) setError(r.error);
            } catch {
              setError("Sem conexão com o servidor. Tente novamente.");
            }
          })
        }
      >
        {pending ? "Registrando…" : "Aceitar termos"}
      </Button>
      {error && <Alert variant="danger">{error}</Alert>}
    </div>
  );
}
