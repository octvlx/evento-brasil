import Link from "next/link";
import { Suspense } from "react";
import { CalendarPlus, ChevronDown, Ticket, UserRound } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { getActiveMembership, getCurrentUser } from "@/server/auth/current";
import { LogoutButton } from "@/features/auth/logout-button";
import { ClearOfflineCheckinWhenSignedOut } from "@/features/checkin/offline-cleanup";
import { Logo } from "./logo";
import { HeaderSearch, HeaderSearchMobile } from "./header-search";
import { HeaderShell } from "./header-shell";
import { HoverDetails } from "./hover-details";

export function SiteHeader() {
  return (
    // Vidro escuro ("a cidade à noite"): ganha sombra e fio de luz ao rolar e, no celular,
    // some ao descer e volta ao subir (HeaderShell). O conteúdo continua no servidor.
    <HeaderShell>
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-2 px-3 sm:gap-3 sm:px-6">
        {/* Celular: logo e margens menores para caber lupa, Entrar e Criar conta; abaixo de
            370 px fica só o símbolo (o link mantém o nome acessível). */}
        <Logo inverted className="shrink-0 max-sm:text-base" wordmarkClassName="max-[369px]:hidden" />
        {/* useSearchParams/usePathname são dados de runtime: Suspense com Cache Components. */}
        <Suspense fallback={<div className="ml-2 hidden h-11 max-w-xl flex-1 rounded-full bg-white/10 md:block lg:ml-6" />}>
          <HeaderSearch />
        </Suspense>
        <div className="ml-auto flex items-center gap-1 sm:gap-2">
          <Suspense fallback={null}>
            <HeaderSearchMobile />
          </Suspense>
          <Link
            href="/organizador"
            aria-label="Para organizadores"
            title="Para organizadores"
            // Tablet: só o ícone, para a busca não ficar espremida.
            className="hidden h-9 items-center gap-1.5 rounded-full border border-white/15 px-2.5 text-sm font-semibold text-white/80 transition hover:border-lime/60 hover:text-white md:inline-flex lg:px-3.5"
          >
            <CalendarPlus className="size-4 text-lime" aria-hidden />
            <span className="hidden lg:inline">Para organizadores</span>
          </Link>
          <Suspense fallback={<div className="h-9 w-24 rounded-full bg-white/10" />}>
            <UserMenu />
          </Suspense>
        </div>
      </div>
    </HeaderShell>
  );
}

// Botões sobre o vidro escuro: texto claro e foco com anel limão (o pink fica abaixo de 4,5:1 ali).
const ON_DARK_GHOST = "text-white/85 hover:bg-white/10 hover:text-white focus-visible:ring-lime focus-visible:ring-offset-night";

async function UserMenu() {
  const user = await getCurrentUser();
  if (!user) {
    return (
      <div className="flex items-center gap-1 sm:gap-2">
        <ClearOfflineCheckinWhenSignedOut />
        <Link href="/entrar" className={cn(buttonVariants({ variant: "ghost", size: "sm" }), ON_DARK_GHOST, "max-sm:px-2.5")}>
          Entrar
        </Link>
        {/* A única ação principal do header: limão sobre a noite, com brilho no hover. */}
        <Link href="/registrar" className={cn(buttonVariants({ variant: "accent", size: "sm" }), "hover:shadow-glow-lime focus-visible:ring-lime focus-visible:ring-offset-night max-sm:px-3")}>
          Criar conta
        </Link>
      </div>
    );
  }
  const { memberships } = await getActiveMembership(user.id);
  const isOrganizer = memberships.some((m) => m.role !== "CHECKIN_STAFF");
  const isStaff = memberships.length > 0;
  return (
    <div className="flex items-center gap-1">
      {/* cn (twMerge): sem ele o inline-flex da base vence o hidden e o link aparecia no celular. */}
      <Link href="/meus-ingressos" aria-label="Meus ingressos" title="Meus ingressos" className={cn(buttonVariants({ variant: "ghost", size: "sm" }), ON_DARK_GHOST, "hidden sm:inline-flex max-lg:px-2.5")}>
        <Ticket className="text-lime" aria-hidden /> <span className="hidden lg:inline">Meus ingressos</span>
      </Link>
      {/* Abre com o mouse em cima e recolhe ao sair; toque e teclado abrem pelo resumo. */}
      <HoverDetails className="group relative">
        <summary className="flex h-10 cursor-pointer list-none items-center gap-1.5 rounded-full border border-white/15 px-1.5 pr-2.5 text-sm font-semibold text-white/85 transition hover:border-white/30 hover:text-white group-open:border-lime/60 [&::-webkit-details-marker]:hidden">
          <span className="grid size-7 place-items-center rounded-full bg-gradient-to-br from-lime to-secondary text-xs font-extrabold text-night">
            {user.name.slice(0, 1).toUpperCase()}
          </span>
          <ChevronDown className="size-4 transition group-open:rotate-180" aria-hidden />
          <span className="sr-only">Menu da conta</span>
        </summary>
        {/* pt-2 (não mt-2): o espaço até o menu faz parte dele, e o mouse não "sai" no caminho. */}
        <div className="absolute right-0 top-full z-50 w-60 pt-2">
        {/* Card claro: o foco volta ao pink (o limão do header some sobre o branco). */}
        <nav className="overflow-hidden rounded-2xl border border-border bg-card p-1.5 text-foreground shadow-xl [--ring:var(--secondary)]">
          <p className="truncate px-3 py-2 text-xs text-muted-foreground">
            <UserRound className="mr-1 inline size-3.5" aria-hidden />
            {user.email}
          </p>
          <MenuLink href="/meus-ingressos">Meus ingressos</MenuLink>
          <MenuLink href="/meus-pedidos">Meus pedidos</MenuLink>
          <MenuLink href="/minha-conta">Minha conta</MenuLink>
          {isOrganizer && <MenuLink href="/organizador">Painel do organizador</MenuLink>}
          {isStaff && <MenuLink href="/check-in">Check-in</MenuLink>}
          {user.platformRole === "ADMIN" && <MenuLink href="/admin">Administração</MenuLink>}
          <LogoutButton userId={user.id} className="w-full rounded-xl px-3 py-2 text-left text-sm font-medium text-destructive hover:bg-muted">Sair</LogoutButton>
        </nav>
        </div>
      </HoverDetails>
    </div>
  );
}

function MenuLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link href={href} className="block rounded-xl px-3 py-2 text-sm font-medium hover:bg-muted">
      {children}
    </Link>
  );
}
