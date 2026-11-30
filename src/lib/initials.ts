/** Iniciais do nome (primeira e última palavra, até duas letras) para o avatar. */
export function initialsOf(name: string) {
  // Só letras e números: "Ana (demo)" vira "AD", não "A(".
  const parts = name
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter(Boolean);
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? parts[parts.length - 1][0] : "";
  return (first + last).toUpperCase() || "?";
}
