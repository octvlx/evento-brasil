"use client";
// Ao voltar no navegador para uma página guardada em cache (bfcache), ele mostra o que a
// pessoa tinha escolhido no formulário, não o que a URL diz. Reiniciar volta os campos aos
// valores vindos da URL (defaultValue).
import { useEffect, useRef } from "react";

export function ResetFormOnShow() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) ref.current?.closest("form")?.reset();
    };
    window.addEventListener("pageshow", onShow);
    return () => window.removeEventListener("pageshow", onShow);
  }, []);
  return <span ref={ref} hidden />;
}
