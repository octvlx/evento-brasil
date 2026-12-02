// Regras da desconexão da conta Mercado Pago da organização (texto compartilhado entre
// o servidor, que decide, e a tela de configurações, que mostra).
//
// Toda cobrança, consulta de pagamento e reembolso de uma venda usa o token OAuth da conta
// que recebeu aquela venda. Sem token, nada disso funciona. Por isso a desconexão:
//   - é recusada enquanto houver dinheiro em andamento que depende do token: pedido
//     aguardando pagamento (PIX em aberto), reembolso pendente, contestação, cancelamento
//     aberto, venda paga de evento que ainda não terminou (pode ser reembolsada) ou
//     venda paga nos últimos MP_DISPUTE_WINDOW_DAYS dias (o comprador ainda pode contestar,
//     e o aviso do Mercado Pago só é conferido com o token da conta que recebeu);
//   - quando permitida, para na hora a venda de ingressos pagos (o checkout recusa e nunca
//     cobra em outra conta); ingressos gratuitos continuam;
//   - deixa os reembolsos de vendas antigas (estornos, reembolsos manuais da plataforma)
//     dependentes de reconectar a MESMA conta Mercado Pago.
// As mesmas regras valem para TROCAR de conta (conectar outra conta por cima da atual ou da
// desconectada): a conferência da conta recebedora passaria a recusar as vendas da anterior.

/**
 * Prazo, contado do pagamento, em que ainda chegam avisos do Mercado Pago sobre a venda
 * (contestação de cartão, devolução do PIX pelo MED, estorno feito no painel). Conservador:
 * as bandeiras aceitam contestação em até 120 dias na maioria dos casos e o Mercado Pago
 * fala em até 180.
 */
export const MP_DISPUTE_WINDOW_DAYS = 180;

export type MpDisconnectBlocker = "PENDING_PAYMENTS" | "UPCOMING_PAID_ORDERS" | "RECENT_PAID_ORDERS" | "OPEN_REFUNDS" | "OPEN_DISPUTES" | "OPEN_CANCELLATIONS";

export const MP_DISCONNECT_BLOCKER_TEXT: Record<MpDisconnectBlocker, string> = {
  PENDING_PAYMENTS: "Há pedidos aguardando pagamento (PIX ou cartão em aberto). Espere o pagamento ou o vencimento da reserva.",
  UPCOMING_PAID_ORDERS: "Há ingressos pagos de eventos que ainda não terminaram. Eles podem precisar de reembolso, que só é feito pela conta que recebeu.",
  RECENT_PAID_ORDERS: `Há vendas pagas nos últimos ${MP_DISPUTE_WINDOW_DAYS} dias. Nesse prazo o comprador ainda pode contestar a cobrança, e o aviso do Mercado Pago só é conferido pela conta que recebeu.`,
  OPEN_REFUNDS: "Há reembolsos pendentes ou com falha.",
  OPEN_DISPUTES: "Há pedidos em contestação ou com reembolso em andamento.",
  OPEN_CANCELLATIONS: "Há pedidos de cancelamento de compradores em aberto.",
};

export function mpDisconnectBlockedMessage(blockers: MpDisconnectBlocker[]): string {
  return ["Ainda não dá para desconectar o Mercado Pago:", ...blockers.map((b) => `• ${MP_DISCONNECT_BLOCKER_TEXT[b]}`)].join("\n");
}

/** Aviso na tela de configurações quando a autorização veio de OUTRA conta e a troca foi recusada. */
export const MP_OTHER_ACCOUNT_REFUSED =
  "A autorização veio de outra conta Mercado Pago. Esta organização ainda depende da conta conectada antes (vendas recentes, pagamentos ou reembolsos em andamento), então a troca não foi feita. Entre no Mercado Pago com a mesma conta de antes e conecte de novo.";
