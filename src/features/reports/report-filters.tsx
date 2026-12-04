// Controles de filtro dos relatórios do organizador (De / Até / Evento + períodos rápidos),
// em formulário GET: os filtros ficam na URL, para compartilhar o link e voltar.
// Usados pelo "Relatório de vendas" e pelas listas de pedidos (que somam campos via `children`).
import type { ReactNode } from "react";
import Link from "next/link";
import { Input, Label, Select } from "@/components/ui/primitives";
import { buttonVariants } from "@/components/ui/button";
import { periodPresets } from "./period";
import { ResetFormOnShow } from "./reset-form-on-show";
import { hrefWith, ORDER_LIST_METHODS, ORDER_LIST_STATUSES, orderFilterQuery, type OrderFilterNames, type OrderListParams } from "./order-filters";

type Params = Record<string, string | undefined | null>;

export function ReportFilters({
  path,
  hash = "",
  idPrefix,
  label,
  presetsLabel = "Períodos rápidos",
  names,
  values,
  events,
  keep = {},
  carry = {},
  children,
}: {
  path: string;
  /** Âncora da seção, para voltar a ela depois de filtrar. */
  hash?: string;
  idPrefix: string;
  /** Nome acessível do formulário. */
  label: string;
  presetsLabel?: string;
  names: { de: string; ate: string; evento: string };
  values: { de: string; ate: string; evento: string };
  events: { id: string; title: string }[];
  /** Parâmetros de outras seções da página, preservados (campos ocultos e atalhos). */
  keep?: Params;
  /** Valores dos campos extras (`children`), preservados nos atalhos de período. */
  carry?: Params;
  children?: ReactNode;
}) {
  const hidden = Object.entries(keep).filter((e): e is [string, string] => !!e[1]);
  return (
    <>
      {/* key: com navegação no cliente (atalhos, "Limpar"), campos não controlados só
          acompanham a URL se o formulário for recriado. autoComplete="off": ao voltar no
          navegador, os campos mostram a URL, não o que tinha sido escolhido e enviado. */}
      <form key={JSON.stringify([values, carry, keep])} action={`${path}${hash}`} autoComplete="off" className="mb-3 flex flex-wrap items-end gap-3" aria-label={label}>
        <ResetFormOnShow />
        {hidden.map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={v} />
        ))}
        <div>
          <Label htmlFor={`${idPrefix}-de`}>De</Label>
          <Input id={`${idPrefix}-de`} name={names.de} type="date" defaultValue={values.de} className="mt-1.5 w-auto" />
        </div>
        <div>
          <Label htmlFor={`${idPrefix}-ate`}>Até</Label>
          <Input id={`${idPrefix}-ate`} name={names.ate} type="date" defaultValue={values.ate} className="mt-1.5 w-auto" />
        </div>
        <div className="min-w-0 basis-full sm:basis-auto">
          <Label htmlFor={`${idPrefix}-evento`}>Evento</Label>
          <Select id={`${idPrefix}-evento`} name={names.evento} defaultValue={values.evento} className="mt-1.5 w-full sm:w-auto sm:max-w-xs">
            <option value="">Todos os eventos</option>
            {events.map((e) => (
              <option key={e.id} value={e.id}>
                {e.title}
              </option>
            ))}
          </Select>
        </div>
        {children}
        <button className={buttonVariants({ variant: "secondary" })}>Aplicar</button>
      </form>
      <nav className="mb-4 flex flex-wrap gap-2 text-sm" aria-label={presetsLabel}>
        {periodPresets().map((p) => {
          const active = p.de === values.de && p.ate === values.ate;
          return (
            <Link
              key={p.label}
              href={hrefWith(path, { ...keep, ...carry, [names.de]: p.de, [names.ate]: p.ate, [names.evento]: values.evento }, hash)}
              aria-current={active ? "true" : undefined}
              className={buttonVariants({ variant: active ? "secondary" : "ghost", size: "sm" })}
            >
              {p.label}
            </Link>
          );
        })}
      </nav>
    </>
  );
}

/** Página anterior / próxima de uma lista, preservando os filtros. */
export function Pager({ page, pageCount, href, label }: { page: number; pageCount: number; href: (page: number) => string; label: string }) {
  if (pageCount <= 1) return null;
  return (
    <nav aria-label={label} className="mt-3 flex items-center gap-2 text-sm">
      {page > 1 && (
        <Link className={buttonVariants({ variant: "outline", size: "sm" })} href={href(page - 1)}>
          Anterior
        </Link>
      )}
      <span className="text-muted-foreground">
        Página {page} de {pageCount}
      </span>
      {page < pageCount && (
        <Link className={buttonVariants({ variant: "outline", size: "sm" })} href={href(page + 1)}>
          Próxima
        </Link>
      )}
    </nav>
  );
}

/**
 * Filtros de uma lista de pedidos: os do relatório (De / Até / Evento / atalhos) mais
 * status, forma de pagamento e busca por código ou comprador. Filtrar volta à página 1.
 */
export function OrderListFilters({
  path,
  hash,
  idPrefix,
  label,
  presetsLabel,
  names,
  params,
  eventId,
  events,
  keep,
}: {
  path: string;
  hash?: string;
  idPrefix: string;
  label: string;
  presetsLabel?: string;
  names: OrderFilterNames;
  params: OrderListParams;
  /** Evento já conferido (da organização) ou "". */
  eventId: string;
  events: { id: string; title: string }[];
  keep?: Record<string, string | undefined | null>;
}) {
  const query = orderFilterQuery(params, names, eventId);
  return (
    <ReportFilters
      path={path}
      hash={hash}
      idPrefix={idPrefix}
      label={label}
      presetsLabel={presetsLabel}
      names={names}
      values={{ de: params.period.de, ate: params.period.ate, evento: eventId }}
      events={events}
      keep={keep}
      carry={{ [names.status]: query[names.status], [names.pagamento]: query[names.pagamento], [names.busca]: query[names.busca] }}
    >
      <div>
        <Label htmlFor={`${idPrefix}-status`}>Status</Label>
        <Select id={`${idPrefix}-status`} name={names.status} defaultValue={params.status ?? ""} className="mt-1.5 w-auto">
          <option value="">Pagos e reembolsados</option>
          {Object.entries(ORDER_LIST_STATUSES).map(([value, s]) => (
            <option key={value} value={value}>
              {s.label}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor={`${idPrefix}-pagamento`}>Pagamento</Label>
        <Select id={`${idPrefix}-pagamento`} name={names.pagamento} defaultValue={params.method ?? ""} className="mt-1.5 w-auto">
          <option value="">Todas as formas</option>
          {Object.entries(ORDER_LIST_METHODS).map(([value, m]) => (
            <option key={value} value={value}>
              {m.label}
            </option>
          ))}
        </Select>
      </div>
      <div className="min-w-0 basis-full sm:basis-auto">
        <Label htmlFor={`${idPrefix}-busca`}>Buscar</Label>
        <Input
          id={`${idPrefix}-busca`}
          name={names.busca}
          type="search"
          defaultValue={params.q}
          maxLength={100}
          placeholder="Código do pedido ou comprador"
          className="mt-1.5 w-full sm:w-64"
        />
      </div>
      {Object.values(query).some(Boolean) && (
        <Link href={hrefWith(path, keep ?? {}, hash)} className={buttonVariants({ variant: "ghost" })}>
          Limpar
        </Link>
      )}
    </ReportFilters>
  );
}
