// Filtros das listas de pedidos do organizador (painel e "Vendas e repasses"), lidos da URL.
// Os valores na URL ficam em português; o serviço traduz para os status e métodos do banco.
import { parseSalesPeriod, type SalesPeriod } from "./period";

export const ORDER_LIST_STATUSES = {
  pago: { label: "Pago", statuses: ["PAID", "DISPUTED"] },
  pendente: { label: "Pendente", statuses: ["PENDING_PAYMENT"] },
  reembolsado: { label: "Reembolsado", statuses: ["REFUND_PENDING", "REFUNDED"] },
  cancelado: { label: "Cancelado", statuses: ["CANCELLED", "EXPIRED", "PAYMENT_FAILED"] },
  todos: { label: "Todos", statuses: ["PENDING_PAYMENT", "PAID", "PAYMENT_FAILED", "EXPIRED", "CANCELLED", "REFUND_PENDING", "REFUNDED", "DISPUTED"] },
} as const;
export type OrderListStatus = keyof typeof ORDER_LIST_STATUSES;
/** Sem status na URL: pedidos vendidos (pagos, em disputa ou reembolsados), como as listas mostravam antes. */
export const DEFAULT_ORDER_STATUSES = ["PAID", "REFUND_PENDING", "REFUNDED", "DISPUTED"] as const;

export const ORDER_LIST_METHODS = {
  pix: { label: "PIX", method: "PIX" },
  cartao: { label: "Cartão", method: "CREDIT_CARD" },
  gratuito: { label: "Gratuito", method: "FREE" },
} as const;
export type OrderListMethod = keyof typeof ORDER_LIST_METHODS;

export const PAYMENT_METHOD_LABEL: Record<string, string> = { PIX: "PIX", CREDIT_CARD: "Cartão", FREE: "Gratuito" };

/** Nomes dos parâmetros na URL; `prefix` separa duas listas na mesma página. */
export function orderFilterNames(prefix = "") {
  return {
    de: `${prefix}de`,
    ate: `${prefix}ate`,
    evento: `${prefix}evento`,
    status: `${prefix}status`,
    pagamento: `${prefix}pagamento`,
    busca: `${prefix}busca`,
    pagina: `${prefix}pagina`,
  };
}
export type OrderFilterNames = ReturnType<typeof orderFilterNames>;

export type RawSearchParams = Record<string, string | string[] | undefined>;
/** Primeiro valor de um parâmetro (repetido na URL vira lista). */
export const param = (sp: RawSearchParams, key: string) => {
  const v = sp[key];
  return (Array.isArray(v) ? v[0] : v) ?? "";
};

export interface OrderListParams {
  period: SalesPeriod;
  /** Id do evento como veio na URL; a página confere se é da organização. */
  evento: string;
  status: OrderListStatus | null;
  method: OrderListMethod | null;
  q: string;
  page: number;
}

/** Valores inválidos são ignorados (voltam ao padrão), nunca viram erro. */
export function parseOrderListParams(sp: RawSearchParams, names: OrderFilterNames): OrderListParams {
  const status = param(sp, names.status);
  const method = param(sp, names.pagamento);
  const page = Math.trunc(Number(param(sp, names.pagina)));
  return {
    period: parseSalesPeriod({ de: param(sp, names.de), ate: param(sp, names.ate) }),
    evento: param(sp, names.evento),
    status: Object.hasOwn(ORDER_LIST_STATUSES, status) ? (status as OrderListStatus) : null,
    method: Object.hasOwn(ORDER_LIST_METHODS, method) ? (method as OrderListMethod) : null,
    q: param(sp, names.busca).trim().slice(0, 100),
    page: Number.isFinite(page) && page > 0 ? page : 1,
  };
}

/** Link com os parâmetros (sem os vazios). */
export function hrefWith(path: string, params: Record<string, string | undefined | null>, hash = "") {
  const q = new URLSearchParams(Object.entries(params).filter((e): e is [string, string] => !!e[1]));
  return (q.size ? `${path}?${q}` : path) + hash;
}

/** Os filtros da lista como parâmetros de URL (sem a página). */
export function orderFilterQuery(p: Omit<OrderListParams, "page">, names: OrderFilterNames, eventId: string) {
  return {
    [names.de]: p.period.de,
    [names.ate]: p.period.ate,
    [names.evento]: eventId,
    [names.status]: p.status ?? "",
    [names.pagamento]: p.method ?? "",
    [names.busca]: p.q,
  };
}
