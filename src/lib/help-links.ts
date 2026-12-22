/** Canal de cancelamento/arrependimento (Decreto 13.108/2026, R5): seção da Central de ajuda. */
export const CANCEL_HELP_HREF = "/ajuda#cancelamento";

/** "Publique seu evento": página explicativa, aberta sem login. */
export const PUBLISH_EVENT_INFO_HREF = "/publique-seu-evento";

/** "Começar a publicar": cadastro de organizador (pede login e volta; quem já organiza vai para o painel). */
export const START_PUBLISHING_HREF = "/organizador/cadastro";

/** "Criar conta" de quem quer publicar: depois do cadastro, segue para o de organizador. */
export const SIGN_UP_TO_PUBLISH_HREF = `/registrar?next=${encodeURIComponent(START_PUBLISHING_HREF)}`;

/** Painel do organizador (pede login). */
export const ORGANIZER_DASHBOARD_HREF = "/organizador";

/** Ajuda do Mercado Pago sobre tarifas e prazos para receber o dinheiro das vendas. */
export const MP_FEES_HELP_URL = "https://www.mercadopago.com.br/ajuda/33399";

/** Central de ajuda, grupo de perguntas de organizadores. */
export const HELP_FOR_ORGANIZERS_HREF = "/ajuda#para-organizadores";
