import Link from "next/link";
import { Suspense } from "react";
import { PanelFrame } from "./panel-frame";
import { PanelNavLinks, PanelNavList, type PanelNavItem } from "./panel-nav";

/**
 * Painéis (organizador e admin): barra lateral com grupos e ícones, recolhível no desktop
 * e em menu no celular (PanelFrame). `nav` monta o menu aqui; `aside` traz conteúdo extra
 * (o seletor de organização, ou o menu do admin, filtrado pelo papel no servidor).
 */
export function PanelShell({
  title,
  nav,
  aside,
  children,
  collapsible,
}: {
  title: string;
  nav: PanelNavItem[];
  aside?: React.ReactNode;
  children: React.ReactNode;
  /** Começa recolhido no desktop (só ícones): painéis com tabelas largas, como o admin. */
  collapsible?: boolean;
}) {
  return (
    <PanelFrame
      title={title}
      defaultCollapsed={collapsible}
      sidebar={
        <>
          {aside}
          {nav.length > 0 && (
            // usePathname é dado de runtime: Suspense com Cache Components (o fallback é o mesmo menu, sem destaque).
            <Suspense fallback={<PanelNavList items={nav} />}>
              <PanelNavLinks items={nav} root={nav[0].href} />
            </Suspense>
          )}
        </>
      }
    >
      {children}
    </PanelFrame>
  );
}

export function PageTitle({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="font-display text-2xl font-extrabold sm:text-3xl">
          {title}
        </h1>
        {subtitle && (
          <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>
        )}
      </div>
      {actions}
    </div>
  );
}

export function StatCard({
  label,
  value,
  hint,
  href,
}: {
  label: string;
  value: string;
  hint?: string;
  /** Com link, o cartão inteiro leva à lista correspondente. */
  href?: string;
}) {
  const body = (
    <>
      <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
      <p className="mt-1 text-2xl font-extrabold tracking-tight tabular-nums">
        {value}
      </p>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
    </>
  );
  const box = "rounded-2xl border border-border bg-card p-4 shadow-card";
  return href ? (
    <Link
      href={href}
      className={`${box} block transition-colors hover:border-primary/40 hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary`}
    >
      {body}
    </Link>
  ) : (
    <div className={box}>{body}</div>
  );
}
