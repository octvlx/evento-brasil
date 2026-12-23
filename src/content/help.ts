// Conteúdo da Central de ajuda (/ajuda): temas com perguntas e respostas. Os prazos vêm
// das mesmas constantes que o sistema aplica, para o texto não ficar desatualizado.
// tests/unit/help-content.test.ts confere âncoras e links.
import "server-only";
import { MP_FEES_HELP_URL, ORGANIZER_DASHBOARD_HREF, PUBLISH_EVENT_INFO_HREF, START_PUBLISHING_HREF } from "@/lib/help-links";
import { MAX_SEATS_PER_TYPE } from "@/server/services/seats";
import { OFFLINE_PACKAGE_TTL_MS } from "@/server/services/checkin";
import { DEFAULT_TRANSFER_POLICY, TRANSFER_ACCEPT_WINDOW_HOURS } from "@/lib/transfer-policy";
import { env } from "@/server/env";
import { PIX_VALIDITY_MINUTES } from "@/server/payments/types";
import { PROVISIONAL_CANCELLATION_RESPONSE_DAYS } from "@/server/services/cancellation-requests";
import { ARREPENDIMENTO_DAYS, DEFAULT_REFUND_POLICY } from "@/server/services/refunds";

export interface HelpLink {
  /** Rota do site, âncora desta página (#id) ou endereço externo (https://), aberto em outra aba. */
  href: string;
  label: string;
}

export interface HelpQuestion {
  /** Âncora da pergunta (/ajuda#<id>). */
  id: string;
  question: string;
  /** Parágrafos da resposta. */
  answer: string[];
  links?: HelpLink[];
}

export type HelpTopicId =
  | "comprar"
  | "ingressos"
  | "transferencia"
  | "cancelamento"
  | "meia-entrada"
  | "taxas"
  | "conta"
  | "organizadores"
  | "recebimento"
  | "portaria"
  | "vendas";

/** Perfil de quem procura ajuda: a página agrupa os temas por perfil. */
export type HelpAudience = "comprador" | "organizador";

export interface HelpTopic {
  /** Âncora do tema. "cancelamento", "transferencia" e "taxas" são usadas por links do site. */
  id: HelpTopicId;
  audience: HelpAudience;
  title: string;
  summary: string;
  questions: HelpQuestion[];
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function helpTopics(): HelpTopic[] {
  const reservationMinutes = env().RESERVATION_MINUTES;
  const { transferDeadlineHours, transferMaxTransfers } = DEFAULT_TRANSFER_POLICY;
  const { refundWindowDays, refundMinHoursBeforeEvent } = DEFAULT_REFUND_POLICY;

  return [
    {
      id: "comprar",
      audience: "comprador",
      title: "Comprar ingressos",
      summary: "Reserva, pagamento e confirmação do pedido.",
      questions: [
        {
          id: "como-comprar",
          question: "Como eu compro um ingresso?",
          answer: [
            "Na página do evento, escolha o tipo e a quantidade de ingressos e toque em comprar. Você precisa estar com a conta criada e o e-mail confirmado.",
            `Os ingressos ficam reservados por ${plural(reservationMinutes, "minuto", "minutos")} enquanto você paga, com uma contagem regressiva na tela. Ao gerar o PIX, o prazo passa a ser de pelo menos ${PIX_VALIDITY_MINUTES} minutos. Nesse tempo, o preço não muda.`,
          ],
        },
        {
          id: "formas-de-pagamento",
          question: "Quais são as formas de pagamento?",
          answer: [
            "PIX e cartão, pelo Mercado Pago. No PIX, o QR code e o código copia e cola aparecem aqui no site. No cartão, o pagamento acontece no ambiente do próprio Mercado Pago: a TICKET24 não recebe nem guarda os dados do seu cartão.",
          ],
        },
        {
          id: "paguei-e-nao-recebi",
          question: "Paguei, mas o ingresso não apareceu. E agora?",
          answer: [
            "O ingresso só é emitido quando o Mercado Pago confirma o pagamento. No PIX isso costuma levar poucos segundos; no cartão, a análise pode levar alguns minutos.",
            "Veja a situação na página do pedido, em Meus pedidos. Confira também a caixa de spam do seu e-mail. Se o pagamento foi confirmado e o ingresso não aparece, fale com o atendimento informando o código do pedido.",
          ],
          links: [
            { href: "/meus-pedidos", label: "Meus pedidos" },
            { href: "#contato", label: "Falar com o atendimento" },
          ],
        },
        {
          id: "pedido-expirou",
          question: "O meu pedido expirou. Fui cobrado?",
          answer: [
            "Não. Se o pagamento não é confirmado até o fim da reserva, o pedido expira, nada é cobrado e os ingressos voltam a ficar disponíveis. Você pode fazer um pedido novo.",
            "Se o pagamento for confirmado depois que o pedido expirou, os ingressos são emitidos se ainda houver disponibilidade. Se tiverem esgotado, o valor é devolvido automaticamente.",
          ],
        },
        {
          id: "pix-expirou",
          question: "O código PIX expirou antes de eu pagar. E agora?",
          answer: [
            `O código PIX vale por cerca de ${PIX_VALIDITY_MINUTES} minutos depois de gerado, e os ingressos ficam reservados durante a contagem na tela. Se o código vencer antes de você pagar, nada é cobrado: gere um novo pedido e não pague o código antigo.`,
            "Volte à página do evento e faça um pedido novo, que gera outro código. Se você pagou no último instante, veja a pergunta sobre pedido expirado logo abaixo.",
          ],
          links: [{ href: "#pedido-expirou", label: "O meu pedido expirou" }],
        },
        {
          id: "cupom-de-desconto",
          question: "Como uso um cupom de desconto?",
          answer: [
            "Na página do evento, toque em \"Tenho um cupom de desconto\" e digite o código antes de comprar. Se você chegou por um link de divulgação com cupom, ele já aparece aplicado, e você pode removê-lo.",
            "O desconto aparece no valor antes do pagamento. Cupons não valem para meia-entrada nem para ingressos gratuitos, e o organizador pode limitar a validade e o número de usos por pessoa.",
          ],
        },
        {
          id: "lugar-marcado",
          question: "Como escolho o meu lugar em evento com lugar marcado?",
          answer: [
            "Quando o ingresso tem lugar marcado, a página do evento mostra o mapa de assentos: toque nos lugares livres, na quantidade que você vai comprar. Os assentos ficam reservados para você enquanto você paga.",
            "Se outra pessoa reservar o mesmo assento antes, a revisão da compra avisa e pede outro. O assento escolhido aparece no ingresso.",
          ],
        },
        {
          id: "dados-na-primeira-compra",
          question: "Por que pedem CPF e endereço na primeira compra?",
          answer: [
            "Para identificar quem compra e prevenir fraudes. O CPF é guardado cifrado e aparece mascarado na tela. O endereço fica salvo para as próximas compras, e você pode corrigi-lo na revisão da compra.",
          ],
          links: [{ href: "/privacidade", label: "Política de privacidade" }],
        },
        {
          id: "limite-por-conta",
          question: "Existe limite de ingressos por pessoa?",
          answer: ["Sim, quando o organizador define. O limite por pedido e por conta aparece na página do evento e vale também para ingressos recebidos por transferência."],
        },
      ],
    },
    {
      id: "ingressos",
      audience: "comprador",
      title: "Ingressos e entrada",
      summary: "Onde ficam os ingressos e como entrar no evento.",
      questions: [
        {
          id: "onde-estao-meus-ingressos",
          question: "Onde estão os meus ingressos?",
          answer: ["Em Meus ingressos, na sua conta. Você também recebe um e-mail de confirmação com o link para cada ingresso."],
          links: [{ href: "/meus-ingressos", label: "Meus ingressos" }],
        },
        {
          id: "nao-recebi-o-ingresso",
          question: "Não recebi o e-mail com o ingresso.",
          answer: [
            "O ingresso não depende do e-mail: assim que o pagamento é confirmado, ele aparece em Meus ingressos, na conta usada na compra. Basta entrar com o mesmo e-mail.",
            "O e-mail \"Seus ingressos chegaram\" vai para o endereço da sua conta. Confira o spam e as abas de promoções. Se o pedido ainda aparece como aguardando pagamento, o ingresso ainda não foi emitido.",
          ],
          links: [
            { href: "/meus-ingressos", label: "Meus ingressos" },
            { href: "#paguei-e-nao-recebi", label: "Paguei, mas o ingresso não apareceu" },
          ],
        },
        {
          id: "como-entrar",
          question: "Como eu entro no evento?",
          answer: [
            "Abra o ingresso no celular e mostre o QR code na entrada. Ele muda a cada 30 segundos, então a equipe lê o código ao vivo, na sua tela.",
            "Os botões da Apple Wallet e do Google Wallet, quando aparecem, guardam o ingresso no celular para você achá-lo fácil. Na entrada vale o QR que muda, na página do ingresso; a própria página avisa quando o QR do Google Wallet também vale.",
            "Leve o celular com bateria e abra o ingresso antes de chegar à fila.",
          ],
        },
        {
          id: "sem-internet-na-fila",
          question: "E se eu ficar sem internet na fila?",
          answer: [
            "O QR code é gerado no próprio celular. Abra o ingresso enquanto ainda tem sinal e deixe a página aberta: o código continua mudando mesmo sem internet.",
          ],
        },
        {
          id: "qr-recusado",
          question: "A portaria recusou o meu QR code. Por quê?",
          answer: [
            "Os motivos mais comuns: o ingresso já foi usado; ele foi transferido, e o QR antigo deixou de valer; o pedido foi reembolsado ou cancelado; ou o código mostrado era um print ou foto.",
            "Confira a situação do ingresso em Meus ingressos e mostre o QR ao vivo, com o brilho da tela alto. Se o ingresso aparece válido e mesmo assim não foi aceito, fale com a equipe do evento no local.",
          ],
          links: [{ href: "/meus-ingressos", label: "Meus ingressos" }],
        },
        {
          id: "print-ou-pdf",
          question: "Posso entrar com print, foto ou o PDF do ingresso?",
          answer: [
            "Depende do evento. Na maioria, o QR code muda a cada 30 segundos, e prints, fotos, impressões e o PDF não são aceitos na entrada: o PDF serve só como comprovante da compra.",
            "Alguns organizadores escolhem o PDF com QR fixo. Nesses eventos, a página do ingresso avisa, e o PDF vale na entrada, impresso ou no celular. O QR vale uma única vez: quem chegar primeiro com uma cópia entra no seu lugar, então não compartilhe nem poste foto do ingresso.",
          ],
        },
        {
          id: "sem-bateria",
          question: "Fiquei sem bateria ou sem celular. Consigo entrar?",
          answer: [
            "Procure a equipe da entrada com um documento oficial com foto. Se o organizador liberou a entrada sem QR, a equipe encontra o seu ingresso pelo nome, confere o documento e libera a entrada. O ingresso passa a constar como usado.",
            "Nem todo evento oferece essa opção, e ela depende de internet na portaria. Para não depender dela, carregue o celular e abra o ingresso antes de chegar.",
          ],
        },
        {
          id: "uso-unico",
          question: "O ingresso pode ser usado mais de uma vez?",
          answer: ["Não. Cada ingresso vale uma entrada: a primeira leitura válida registra o uso, e as seguintes são recusadas."],
        },
        {
          id: "documento-na-entrada",
          question: "Preciso levar documento?",
          answer: [
            "O organizador pode pedir documento de identidade na entrada e definir idade mínima. Confira as informações na página do evento. Na meia-entrada, o comprovante do benefício é obrigatório.",
          ],
        },
      ],
    },
    {
      id: "transferencia",
      audience: "comprador",
      title: "Transferir ingresso",
      summary: "Passar o ingresso para outra pessoa, de graça.",
      questions: [
        {
          id: "como-transferir",
          question: "Como transfiro um ingresso para outra pessoa?",
          answer: [
            "Em Meus ingressos, abra o ingresso e escolha transferir. A pessoa precisa ter conta na TICKET24 e aceitar a transferência. A transferência é sempre gratuita.",
            `O convite pode ser aceito por até ${plural(TRANSFER_ACCEPT_WINDOW_HOURS, "hora", "horas")}, dentro do prazo do evento. Enquanto não for aceito, você pode cancelá-lo.`,
          ],
          links: [{ href: "/meus-ingressos", label: "Meus ingressos" }],
        },
        {
          id: "prazo-de-transferencia",
          question: "Até quando posso transferir?",
          answer: [
            `Cada evento define as próprias regras, mostradas na página do evento e no ingresso. Por padrão, o pedido e o aceite devem acontecer até ${plural(transferDeadlineHours, "hora", "horas")} antes do início, com no máximo ${plural(transferMaxTransfers, "transferência aceita", "transferências aceitas")} por ingresso.`,
            "Ingressos já usados, com reembolso em andamento ou de eventos encerrados não podem ser transferidos.",
          ],
        },
        {
          id: "depois-de-aceitar",
          question: "O que acontece depois que a pessoa aceita?",
          answer: [
            "O ingresso passa para a conta dela com um QR code novo. O QR anterior, o PDF e os passes de carteira salvos antes deixam de valer.",
            "Não há como desfazer. Se o evento permitir devolução, ela é uma nova transferência, iniciada por quem está com o ingresso. Um eventual reembolso continua voltando para quem pagou o pedido.",
          ],
        },
      ],
    },
    {
      id: "cancelamento",
      audience: "comprador",
      title: "Cancelar compra e reembolso",
      summary: "Arrependimento, política do evento e estorno.",
      questions: [
        {
          id: "arrependimento",
          question: `Posso desistir da compra em até ${ARREPENDIMENTO_DAYS} dias?`,
          answer: [
            `Sim. Até ${ARREPENDIMENTO_DAYS} dias depois do pagamento, antes do início do evento, você recebe o reembolso integral, com a taxa de serviço, qualquer que seja a política do evento. É o direito de arrependimento do Código de Defesa do Consumidor.`,
            "Basta que nenhum ingresso do pedido tenha sido usado na entrada.",
          ],
        },
        {
          id: "como-pedir-reembolso",
          question: "Como peço o reembolso?",
          answer: [
            "Em Meus pedidos, abra o pedido e toque em \"Solicitar reembolso\". Os ingressos do pedido são cancelados na hora, e a página mostra o andamento do estorno.",
            "Pedidos de valor alto podem passar por uma aprovação antes do estorno.",
          ],
          links: [{ href: "/meus-pedidos", label: "Meus pedidos" }],
        },
        {
          id: "depois-de-7-dias",
          question: `E depois dos ${ARREPENDIMENTO_DAYS} dias?`,
          answer: [
            `Vale a política do evento, mostrada na página dele: até quantos dias depois da compra e até quantas horas antes do início o reembolso é aceito. O padrão de um evento novo é ${plural(refundWindowDays, "dia", "dias")} após a compra e ${plural(refundMinHoursBeforeEvent, "hora", "horas")} antes do início, e o organizador pode oferecer prazos maiores.`,
            "Se o evento informar que a parte fixa da taxa de serviço não é reembolsável, essa parte não é devolvida nesse caso. Isso aparece na página do pedido.",
          ],
        },
        {
          id: "evento-cancelado",
          question: "O evento foi cancelado. Preciso pedir o reembolso?",
          answer: ["Não. Quando o evento é cancelado, o reembolso integral, com todas as taxas, é feito automaticamente para todos os compradores."],
        },
        {
          id: "evento-alterado",
          question: "O evento mudou de data ou de local. Tenho direito ao reembolso?",
          answer: [
            "Quando há uma alteração relevante, como data, local ou atração principal, avisamos por e-mail e abrimos um prazo para você pedir o reembolso integral, com todas as taxas, mesmo fora dos prazos normais. O prazo aparece na página do pedido.",
          ],
        },
        {
          id: "prazo-do-estorno",
          question: "Quanto tempo o dinheiro leva para voltar?",
          answer: [
            "O estorno é feito no mesmo meio de pagamento. No PIX, o valor volta para a conta de origem, em geral rapidamente. No cartão, o estorno aparece na fatura conforme o prazo do banco emissor, que pode levar uma ou duas faturas.",
          ],
        },
        {
          id: "pedido-aguardando-pagamento",
          question: "Quero cancelar um pedido que ainda não paguei.",
          answer: ["Na página do pedido, use \"Cancelar pedido\". Nada é cobrado e a reserva é liberada."],
        },
        {
          id: "fora-das-condicoes",
          question: "O meu caso não se encaixa nessas regras. O que faço?",
          answer: [
            `Abra um pedido de cancelamento aqui na Central de ajuda ou na página do pedido. Você recebe um número de protocolo, e a resposta sai em até ${plural(PROVISIONAL_CANCELLATION_RESPONSE_DAYS, "dia", "dias")}.`,
          ],
          links: [{ href: "#solicitar-cancelamento", label: "Pedir cancelamento" }],
        },
      ],
    },
    {
      id: "meia-entrada",
      audience: "comprador",
      title: "Meia-entrada",
      summary: "Quem tem direito e o que levar.",
      questions: [
        {
          id: "quem-tem-direito",
          question: "Quem tem direito à meia-entrada?",
          answer: [
            "Estudantes, pessoas com deficiência e seu acompanhante, quando necessário, jovens de baixa renda de 15 a 29 anos, pessoas com 60 anos ou mais e outros grupos previstos em leis estaduais ou municipais. As regras gerais estão na Lei nº 12.933/2013.",
          ],
        },
        {
          id: "comprovante",
          question: "Preciso comprovar na entrada?",
          answer: [
            "Sim. Ao comprar meia-entrada, você declara ter direito ao benefício e precisa mostrar o documento que comprova esse direito na entrada. Sem ele, o organizador pode impedir o acesso com aquele ingresso.",
          ],
        },
        {
          id: "meia-esgotada",
          question: "Por que a meia-entrada esgotou antes da inteira?",
          answer: [
            "A lei garante que 40% dos ingressos fiquem reservados para meia-entrada até 48 horas antes do evento (72 horas em locais com mais de 10.000 lugares). Quando essa cota acaba, a meia pode esgotar antes. Depois do prazo, a cota não vendida pode ser vendida como inteira.",
          ],
        },
      ],
    },
    {
      id: "taxas",
      audience: "comprador",
      title: "Taxas",
      summary: "O que é a taxa de serviço e quando ela aparece.",
      questions: [
        {
          id: "taxa-de-servico",
          question: "O que é a taxa de serviço?",
          answer: [
            "É o valor que remunera a TICKET24 pela venda, pelo pagamento e pela emissão dos ingressos. Ela pode ter uma parte percentual e uma parte fixa por ingresso, e varia conforme o evento.",
          ],
        },
        {
          id: "onde-aparece-a-taxa",
          question: "Onde vejo o valor da taxa?",
          answer: [
            "Desde o anúncio. Os cards de eventos, a busca e a página do evento mostram o preço total por ingresso com a taxa discriminada, por exemplo \"R$ 110,00 (R$ 100,00 + R$ 10,00 de taxa)\". É o mesmo valor cobrado no pagamento.",
          ],
        },
        {
          id: "taxa-meia-e-gratuito",
          question: "Meia-entrada e ingresso gratuito pagam taxa?",
          answer: [
            "Ingressos gratuitos e cortesias não têm taxa. Na meia-entrada, a parte percentual incide sobre o valor da meia, e a parte fixa é cobrada inteira.",
          ],
        },
      ],
    },
    {
      id: "conta",
      audience: "comprador",
      title: "Conta e dados",
      summary: "Acesso, senha, dados pessoais e exclusão.",
      questions: [
        {
          id: "nao-consigo-entrar",
          question: "Esqueci a senha ou não consigo entrar.",
          answer: [
            "Use \"Esqueci minha senha\" na tela de login para receber um link de troca no seu e-mail. Se você criou a conta com o Google, entre pelo botão do Google.",
          ],
          links: [{ href: "/esqueci-minha-senha", label: "Esqueci minha senha" }],
        },
        {
          id: "confirmar-email",
          question: "Não recebi o e-mail de confirmação.",
          answer: ["Confira a caixa de spam e as abas de promoções. Ao entrar com uma conta ainda não confirmada, a tela mostra o botão \"Reenviar e-mail de confirmação\"."],
        },
        {
          id: "alterar-dados",
          question: "Como altero meus dados?",
          answer: ["Em Minha conta você muda nome e celular. O endereço é corrigido na revisão da próxima compra, e o e-mail é o seu login."],
          links: [{ href: "/minha-conta", label: "Minha conta" }],
        },
        {
          id: "meus-dados",
          question: "Como baixo meus dados ou excluo minha conta?",
          answer: [
            "Em Minha conta você baixa uma cópia dos seus dados e exclui a conta. Ao excluir, nome, e-mail, celular, CPF e endereço são apagados; os registros das compras ficam guardados sem identificar você, pelo prazo que a lei exige.",
          ],
          links: [
            { href: "/minha-conta", label: "Minha conta" },
            { href: "/privacidade", label: "Política de privacidade" },
          ],
        },
      ],
    },
    {
      id: "organizadores",
      audience: "organizador",
      title: "Começar a vender",
      summary: "Cadastro, aprovação e publicação do evento.",
      questions: [
        {
          id: "publicar-evento",
          question: "Como publico um evento?",
          answer: [
            "Cadastre a sua organização, como pessoa física (CPF) ou empresa (CNPJ), e aguarde a aprovação. Depois crie o evento pelo assistente: data, local ou link, ingressos, preços e políticas de reembolso e transferência.",
            "Ao enviar, o evento passa por moderação antes de aparecer no site. Organizações liberadas pela plataforma para publicação automática vão direto ao ar.",
          ],
          links: [
            { href: PUBLISH_EVENT_INFO_HREF, label: "Publique seu evento" },
            { href: START_PUBLISHING_HREF, label: "Cadastrar organização" },
          ],
        },
        {
          id: "prazo-de-aprovacao",
          question: "Quanto tempo leva a aprovação?",
          answer: [
            "Até 24 horas, tanto para o cadastro da organização quanto para cada evento enviado. Enquanto isso, a situação aparece como \"em análise\" no painel do organizador.",
            "Se algo for recusado, o motivo é informado no painel, e você pode corrigir e enviar de novo.",
          ],
          links: [{ href: ORGANIZER_DASHBOARD_HREF, label: "Painel do organizador" }],
        },
        {
          id: "evento-gratuito",
          question: "Posso fazer um evento gratuito?",
          answer: [
            "Sim. Crie o tipo de ingresso com preço R$ 0,00. Ingresso gratuito não paga comissão e não passa por pagamento, então não exige conta do Mercado Pago. O público reserva com a conta e recebe o ingresso com QR code, como num evento pago.",
          ],
        },
      ],
    },
    {
      id: "recebimento",
      audience: "organizador",
      title: "Recebimento, tarifas e estornos",
      summary: "Mercado Pago, repasses, comissão e reembolsos.",
      questions: [
        {
          id: "conectar-mercado-pago",
          question: "Como conecto a conta do Mercado Pago?",
          answer: [
            "Depois que a organização é aprovada, abra Configurações no painel do organizador e, em Conta de recebimento, toque em \"Conectar Mercado Pago\". Você entra na sua conta do Mercado Pago e autoriza a TICKET24 a criar as cobranças das suas vendas.",
            "Sem a conta conectada, só é possível vender ingressos gratuitos. A mesma tela mostra se o PIX está disponível na sua conta. Se você desconectar, a venda de ingressos pagos fica pausada, e os reembolsos de vendas antigas exigem reconectar a mesma conta.",
          ],
          links: [{ href: "/organizador/configuracoes", label: "Configurações" }],
        },
        {
          id: "como-recebo",
          question: "Como e quando recebo o dinheiro das vendas?",
          answer: [
            "Em cada venda, o Mercado Pago divide o valor automaticamente: a taxa de serviço vai para a TICKET24 e o restante vai direto para a sua conta do Mercado Pago. A TICKET24 não guarda nem transfere o seu dinheiro.",
            "O Mercado Pago desconta a tarifa dele pelo processamento e define quando o valor fica disponível, com prazos diferentes para PIX e cartão. No painel, em Vendas e repasses, você vê quanto já foi liberado e quando cada venda fica disponível.",
          ],
          links: [
            { href: "/organizador/vendas", label: "Vendas e repasses" },
            { href: MP_FEES_HELP_URL, label: "Tarifas e prazos do Mercado Pago" },
          ],
        },
        {
          id: "comissao",
          question: "Quanto a TICKET24 cobra?",
          answer: [
            "Há uma comissão por ingresso pago, cobrada do comprador como taxa de serviço e mostrada separada no preço desde o anúncio. Os valores em vigor, com exemplos e um simulador de repasse, estão na página Publique seu evento.",
            "Ingresso gratuito não paga comissão. A tarifa do Mercado Pago pelo processamento é à parte, conforme a tabela dele.",
          ],
          links: [{ href: `${PUBLISH_EVENT_INFO_HREF}#taxas`, label: "Ver comissões e taxas" }],
        },
        {
          id: "estorno-saldo",
          question: "De onde sai o dinheiro dos reembolsos?",
          answer: [
            "Do saldo da sua conta do Mercado Pago. Como o dinheiro das vendas fica na sua conta, no estorno o Mercado Pago devolve o valor ao comprador debitando a sua conta e a da TICKET24, na mesma proporção da divisão da venda.",
            "Mantenha saldo suficiente na conta, também para contestações de compra no cartão. Sem saldo, o Mercado Pago recusa o estorno até a conta ter dinheiro de novo.",
            "O comprador pede o reembolso pela página do pedido, dentro da política do evento e do direito de arrependimento. Se o evento for cancelado, todos os compradores recebem o reembolso integral automaticamente. Reembolsos de valor alto pedidos pela equipe da plataforma esperam a aprovação do responsável ou do financeiro, em Reembolsos.",
          ],
          links: [
            { href: "/organizador/reembolsos", label: "Reembolsos" },
            { href: "/termos-organizador", label: "Termos do organizador" },
          ],
        },
      ],
    },
    {
      id: "portaria",
      audience: "organizador",
      title: "Portaria e check-in",
      summary: "Equipe de entrada, leitor, atalho e modo offline.",
      questions: [
        {
          id: "check-in",
          question: "Como funciona o check-in na portaria?",
          answer: [
            "Em Equipe, convide as pessoas da portaria com o papel Equipe de check-in e marque em quais eventos cada uma trabalha. Quem tem papel de Responsável, Administrador ou Gestor de eventos já vê todos os eventos da organização.",
            "Na entrada, abra Check-in no celular, escolha o evento e ative a câmera. O leitor confere o QR code ao vivo, avisa se o ingresso já foi usado, transferido ou cancelado e impede entradas duplicadas. A portaria abre no horário definido no evento e fecha 12 horas depois do término.",
          ],
          links: [
            { href: "/organizador/equipe", label: "Equipe" },
            { href: "/check-in", label: "Abrir o check-in" },
          ],
        },
        {
          id: "atalho-portaria",
          question: "Como coloco a Portaria na tela inicial do celular?",
          answer: [
            "Abra o Check-in no navegador do celular e use \"Adicionar à tela inicial\" (no iPhone, pelo botão de compartilhar do Safari). Aparece o atalho Portaria, que abre direto na lista de eventos da portaria, sem loja de aplicativos.",
          ],
          links: [{ href: "/check-in", label: "Abrir o check-in" }],
        },
        {
          id: "portaria-offline",
          question: "A internet do local é ruim. O check-in funciona offline?",
          answer: [
            `Sim, se você se preparar antes. Na tela de leitura do evento, com internet e a partir de ${plural(OFFLINE_PACKAGE_TTL_MS / 3_600_000, "hora", "horas")} antes da abertura da portaria, toque em \"Baixar lista para uso offline\". A lista vale por ${plural(OFFLINE_PACKAGE_TTL_MS / 3_600_000, "hora", "horas")}; se a conexão cair, o leitor continua validando com ela e pode ser aberto de novo sem internet no mesmo aparelho.`,
            "As leituras feitas sem internet ficam guardadas e são enviadas quando a conexão volta. Sem internet, cada aparelho só conhece as próprias leituras, então use um aparelho por entrada. O modo offline não funciona em navegação privada, e a lista é apagada do aparelho ao sair da conta.",
          ],
          links: [{ href: "/check-in", label: "Abrir o check-in" }],
        },
        {
          id: "portaria-modo-qr",
          question: "Posso aceitar o ingresso impresso (PDF com QR fixo)?",
          answer: [
            "Sim. Ao criar ou editar o evento, na etapa de configurações, escolha \"PDF com QR fixo\". O PDF do comprador passa a ter o QR de entrada, que vale uma única vez; o QR dinâmico do celular continua valendo.",
            "O padrão é o QR dinâmico, que muda a cada 30 segundos e barra print, foto e cópia. Com o QR fixo, uma cópia do ingresso entra no lugar do titular se chegar primeiro. Depois das primeiras vendas, o evento pode passar para o PDF, mas não voltar ao QR dinâmico, porque os PDFs já impressos deixariam de valer.",
          ],
        },
        {
          id: "portaria-sem-qr",
          question: "Como dar entrada para quem está sem celular ou sem bateria?",
          answer: [
            "Na tela de leitura, toque em \"Entrada sem QR\", busque o titular pelo nome, e-mail ou código, confira um documento com foto, escolha o motivo e libere. A entrada usa a mesma trava da leitura do QR: o mesmo ingresso não entra duas vezes.",
            "O dono, os administradores e os gerentes do evento sempre podem usar. Para a equipe de portaria, marque \"Permitir que a equipe de portaria dê entrada sem QR\" nas configurações do evento. A busca precisa de internet, e cada entrada fica no histórico com o motivo e quem liberou.",
          ],
          links: [{ href: "/check-in", label: "Abrir o check-in" }],
        },
      ],
    },
    {
      id: "vendas",
      audience: "organizador",
      title: "Ingressos, cupons e divulgação",
      summary: "Lugar marcado, cupons e links rastreados.",
      questions: [
        {
          id: "lugar-marcado-organizador",
          question: "Como vendo com lugar marcado?",
          answer: [
            `Na página de edição do evento, em Ingressos, toque em Assentos no tipo de ingresso. Monte as fileiras com a quantidade de lugares e toque num assento para bloqueá-lo (corredor, câmera, cortesia). A quantidade à venda passa a ser o número de assentos livres, até ${MAX_SEATS_PER_TYPE.toLocaleString("pt-BR")} por tipo de ingresso.`,
            "O comprador escolhe o lugar num mapa, e o assento aparece no ingresso. Depois que o tipo de ingresso tem pedidos, o lugar marcado não pode ser desligado, e assentos já reservados ou vendidos não podem sair da grade.",
          ],
          links: [{ href: "/organizador/eventos", label: "Meus eventos" }],
        },
        {
          id: "cupons",
          question: "Como crio cupons de desconto?",
          answer: [
            "Para um evento, use Cupons de desconto na página de edição dele. Para valer em todos os eventos da organização, use Cupons no painel. O desconto pode ser percentual ou um valor fixo por ingresso, com validade, limite total de usos e limite por pessoa.",
            "Cupons valem nos ingressos pagos, exceto meia-entrada. Um cupom de 100% vira cortesia: o ingresso sai por R$ 0,00 e não paga comissão. O uso de cada cupom aparece em Vendas e repasses.",
          ],
          links: [{ href: "/organizador/cupons", label: "Cupons" }],
        },
        {
          id: "links-de-divulgacao",
          question: "Como sei de onde vêm as vendas?",
          answer: [
            "Na página de edição do evento, em Links de divulgação, crie um link para cada canal (Instagram, parceiro, anúncio), com parâmetros UTM e, se quiser, um cupom já aplicado. Cada link conta os cliques e leva o público à página do evento.",
            "As vendas feitas a partir de cada link aparecem em Vendas e repasses, em Vendas por origem. Quando a pessoa clica em mais de um link, vale o último.",
          ],
          links: [{ href: "/organizador/vendas", label: "Vendas e repasses" }],
        },
      ],
    },
  ];
}
