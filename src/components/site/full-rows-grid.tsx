import { Children, isValidElement } from "react";
import { cn } from "@/lib/utils";

// Grade de cards (1, 2, 3 e 4 colunas, como as grades da home) que mostra só linhas
// completas em cada largura: com 8 cards e 3 colunas, aparecem 6, em vez de 3+3+2. No
// celular (1 coluna) aparecem todos. Com menos cards que uma linha, nada é escondido.

const BREAKPOINTS = [
  // Classes literais: o Tailwind só gera o que encontra escrito no código.
  { cols: 2, hidden: "sm:hidden", shown: "sm:block" },
  { cols: 3, hidden: "lg:hidden", shown: "lg:block" },
  { cols: 4, hidden: "xl:hidden", shown: "xl:block" },
] as const;

/** Quantos cards cabem em linhas completas com `cols` colunas (todos, se não completam uma). */
export function fullRowsCount(total: number, cols: number) {
  return total < cols ? total : Math.floor(total / cols) * cols;
}

/** Classes de visibilidade do card `index` numa grade com `total` cards. */
export function fullRowsItemClass(index: number, total: number) {
  const classes: string[] = [];
  let visible = true;
  for (const bp of BREAKPOINTS) {
    const show = index < fullRowsCount(total, bp.cols);
    if (show !== visible) classes.push(show ? bp.shown : bp.hidden);
    visible = show;
  }
  return classes.join(" ");
}

export function FullRowsGrid({ children, className }: { children: React.ReactNode; className?: string }) {
  const items = Children.toArray(children);
  return (
    <div className={cn("grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4", className)}>
      {items.map((child, i) => (
        <div key={isValidElement(child) && child.key != null ? child.key : i} className={cn("[&>*]:h-full", fullRowsItemClass(i, items.length))}>
          {child}
        </div>
      ))}
    </div>
  );
}
