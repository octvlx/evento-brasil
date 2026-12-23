import Link from "next/link";
import { Suspense } from "react";
import { CalendarPlus, ChevronDown, LayoutDashboard, LogOut, Receipt, ScanLine, ShieldCheck, Ticket, UserRound } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { initialsOf } from "@/lib/initials";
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
            // Sem contorno, para não disputar com "Criar conta". Tablet: só o ícone, para a busca
            // não ficar espremida.
            className={cn(buttonVariants({ variant: "ghost", size: "sm" }), ON_DARK_GHOST, "hidden h-10 md:inline-flex max-lg:w-10 max-lg:px-0")}
          >
            <CalendarPlus className="text-lime" aria-hidden />
            <span className="hidden lg:inline">Para organizadores</span>
          </Link>
          <span className="hidden h-5 w-px bg-white/15 md:block" aria-hidden />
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
        <Link href="/entrar" className={cn(buttonVariants({ variant: "ghost", size: "sm" }), ON_DARK_GHOST, "max-sm:px-2.5 sm:h-10 sm:px-4")}>
          Entrar
        </Link>
        {/* A única ação principal do header: limão sobre a noite, com brilho no hover. */}
        <Link href="/registrar" className={cn(buttonVariants({ variant: "accent", size: "sm" }), "hover:shadow-glow-lime focus-visible:ring-lime focus-visible:ring-offset-night sm:h-10 sm:px-5")}>
          Criar conta
        </Link>
      </div>
    );
  }
  const { memberships } = await getActiveMembership(user.id);
  const isOrganizer = memberships.some((m) => m.role !== "CHECKIN_STAFF");
  const isStaff = memberships.length > 0;
  const isAdmin = user.platformRole === "ADMIN";
  return (
    <div className="flex items-center gap-1">
      {/* cn (twMerge): sem ele o inline-flex da base vence o hidden e o link aparecia no celular. */}
      <Link href="/meus-ingressos" aria-label="Meus ingressos" title="Meus ingressos" className={cn(buttonVariants({ variant: "ghost", size: "sm" }), ON_DARK_GHOST, "hidden sm:inline-flex max-lg:px-2.5")}>
        <Ticket className="text-lime" aria-hidden /> <span className="hidden lg:inline">Meus ingressos</span>
      </Link>
      {/* Abre com o mouse em cima e recolhe ao sair; toque e teclado abrem pelo resumo.
          No celular (static) o painel se posiciona pelo header e ocupa a largura toda. */}
      <HoverDetails className="group relative max-sm:static">
        <summary className="flex h-10 cursor-pointer list-none items-center gap-1.5 rounded-full border border-white/15 py-1 pl-1 pr-2.5 text-sm font-semibold text-white/85 transition hover:border-white/30 hover:text-white group-open:border-lime/60 group-open:shadow-glow-lime [&::-webkit-details-marker]:hidden">
          <Avatar name={user.name} />
          <ChevronDown className="size-4 transition group-open:rotate-180" aria-hidden />
          <span className="sr-only">Menu da conta</span>
        </summary>
        {/* pt-2 (não mt-2): o espaço até o menu faz parte dele, e o mouse não "sai" no caminho. */}
        <div className="absolute right-0 top-full z-50 w-72 pt-2 max-sm:inset-x-2 max-sm:w-auto">
          {/* Fundo sólido: dentro do vidro do header, um segundo desfoque não enxerga a página. */}
          <nav aria-label="Conta" className="animate-sheet-in overflow-hidden rounded-3xl border border-white/10 bg-night p-2 text-white shadow-nav">
            <div className="flex items-center gap-3 rounded-2xl bg-white/[0.06] p-3">
              <Avatar name={user.name} size="lg" />
              <div className="min-w-0">
                <p className="truncate font-semibold">{user.name}</p>
                <p className="truncate text-xs text-white/60">{user.email}</p>
              </div>
            </div>
            <MenuGroup title="Minhas compras">
              <MenuLink href="/meus-ingressos" icon={Ticket}>Meus ingressos</MenuLink>
              <MenuLink href="/meus-pedidos" icon={Receipt}>Meus pedidos</MenuLink>
            </MenuGroup>
            <MenuGroup title="Conta">
              <MenuLink href="/minha-conta" icon={UserRound}>Minha conta</MenuLink>
            </MenuGroup>
            {/* Itens de trabalho só para quem tem o vínculo (decidido aqui, no servidor). */}
            {(isOrganizer || isStaff || isAdmin) && (
              <MenuGroup title="Trabalho">
                {isOrganizer && <MenuLink href="/organizador" icon={LayoutDashboard}>Painel do organizador</MenuLink>}
                {isStaff && <MenuLink href="/check-in" icon={ScanLine}>Check-in</MenuLink>}
                {isAdmin && <MenuLink href="/admin" icon={ShieldCheck}>Administração</MenuLink>}
              </MenuGroup>
            )}
            <div className="mt-1 border-t border-white/10 pt-1">
              <LogoutButton userId={user.id} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-white/70 transition hover:bg-white/10 hover:text-white">
                <LogOut className="size-4" aria-hidden /> Sair
              </LogoutButton>
            </div>
          </nav>
        </div>
      </HoverDetails>
    </div>
  );
}

function Avatar({ name, size = "sm" }: { name: string; size?: "sm" | "lg" }) {
  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center rounded-full bg-gradient-to-br from-lime to-secondary font-extrabold text-night",
        size === "lg" ? "size-11 text-sm" : "size-8 text-[11px]",
      )}
      aria-hidden
    >
      {initialsOf(name)}
    </span>
  );
}

function MenuGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={title} className="mt-2">
      <p className="px-3 pb-1 text-[10px] font-bold uppercase tracking-[0.14em] text-white/45">{title}</p>
      {children}
    </div>
  );
}

function MenuLink({ href, icon: Icon, children }: { href: string; icon: typeof Ticket; children: React.ReactNode }) {
  return (
    <Link href={href} className="group/item flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-white/85 transition hover:bg-white/10 hover:text-white">
      <Icon className="size-4 text-white/55 transition group-hover/item:text-lime" aria-hidden />
      {children}
    </Link>
  );
}
