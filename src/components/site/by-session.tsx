import { Suspense, type ReactNode } from "react";
import { getCurrentUser } from "@/server/auth/current";

type Props = { signedIn: ReactNode; signedOut: ReactNode };

/**
 * Conteúdo diferente para quem está logado numa página pré-renderizada. A sessão é dado de
 * runtime: até ela chegar aparece `signedOut`, então os dois devem ocupar o mesmo espaço.
 */
export function BySession(props: Props) {
  return (
    <Suspense fallback={props.signedOut}>
      <Resolved {...props} />
    </Suspense>
  );
}

async function Resolved({ signedIn, signedOut }: Props) {
  return (await getCurrentUser()) ? signedIn : signedOut;
}
