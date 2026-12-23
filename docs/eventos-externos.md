# Eventos externos (descoberta)

Eventos publicados em outras plataformas aparecem na TICKET24 como **"Evento externo"**:
só com dados públicos e factuais, com a fonte visível e um botão **"Ver ingressos no site
oficial"**. A compra acontece fora da plataforma.

## Viabilidade das fontes (verificada em 05/11/2026)

| Fonte | Situação | Por quê |
|---|---|---|
| **Duoticket** (duoticket.com.br) | **Viável — adaptador implementado** (começa pausada) | `robots.txt` permite tudo, exceto `/validador/`. Os termos proíbem copiar marcas, logotipos, slogans, interface e software, não dados factuais de eventos. A home lista os eventos em HTML e a página de cada evento traz título, data (sem horário), local e "Cidade \| Estado". Preço e lotes vêm de endpoints internos via JavaScript: **não usamos**. |
| **Sympla** (sympla.com.br) | **Depende de autorização** — sem coleta | A API oficial é licenciada para integrar a aplicação do próprio usuário, com token por conta de produtor, e não serve como catálogo de terceiros. A divulgação de eventos de terceiros é feita pelo **Programa de Afiliados Sympla** (via Buzzlead), com cadastro e campanhas escolhidas pelos produtores. Os termos definem "crawler" e a coleta de páginas não foi adotada. |
| **Q2 Ingressos** (q2ingressos.com.br) | **Depende de autorização** — sem coleta | O site é um app em JavaScript (Expo) com fila de acesso (queue-it). A lista de eventos só existe via API interna do site, e os termos não são acessíveis sem executar o app. Não há API pública nem feed conhecidos. Não contornamos proteções nem usamos endpoints privados. |

Para liberar Sympla ou Q2 é preciso de uma forma autorizada: a API ou o programa de
afiliados da Sympla, ou um acordo ou feed com a Q2. Com isso, cria-se um adaptador novo em
`src/server/external/adapters/` e a fonte passa a ter coleta.

## Como funciona

- **Tabelas próprias** (`ExternalSource`, `ExternalEvent`, `ExternalImportRun`, migração
  `20261106120000_external_events`, só aditiva). Eventos externos não são `Event`: não
  passam por pedidos, estoque, ingressos, check-in, comissão nem razão financeiro.
- **Coleta segura** (`src/server/external/safe-fetch.ts`):
  - só HTTPS e só os hosts da fonte, conferidos também em cada redirecionamento;
  - DNS conferido contra localhost e redes privadas ou reservadas;
  - timeout, limite de tamanho e tentativas com espera progressiva;
  - identificação `TICKET24Bot`.
- **Adaptador por fonte** (`src/server/external/adapters/*.ts`). Texto de terceiros vira
  texto puro (`text.ts`), sem HTML.
- **Importação** (`runExternalImport` em `src/server/services/external-events.ts`):
  - **Idempotente:** a chave é a fonte mais o id na fonte, e a URL é única. Evento igual só
    renova `lastSeenAt`.
  - **Mudanças:** data, local, preço e status atualizam o mesmo registro (detecção por
    hash).
  - **Limites:** até 50 eventos por execução manual e 25 no cron, com pausa de 1,2 s entre
    páginas. Uma importação por vez por fonte.
  - **Falhas:** a falha de uma página não para as outras. A falha da listagem não apaga nem
    marca nada.
  - **Ausência:** só é marcada (`MISSING`) com a listagem **inteira** lida e sem erros.
    **Nunca apaga.**
  - **Cancelamento:** só quando a página diz explicitamente.
  - **Preço:** ausente fica `UNKNOWN` e nunca vira gratuito, com um `CHECK` no banco.
  - **Horário:** sem horário, a data vale como dia inteiro (`hasTime = false`), no fuso da UF.
  - **Possível duplicado:** mesmo dia, mesma cidade e título parecido com outra fonte ou com
    um evento nativo. Só sinaliza para revisão, nunca une.
  - Evento novo entra em **revisão** (`PENDING_REVIEW`).
- **Agendamento:** etapa `runExternalSyncIfDue` no cron de manutenção, no máximo a cada 6 h
  por fonte ativa. Nenhuma coleta acontece em requisição de visitante.
- **Administração** (`/admin/eventos-externos`, permissão `events:moderate`):
  - fontes, com ativar ou pausar; fontes que precisam de autorização não podem ser ativadas;
  - importação limitada;
  - últimas execuções, com os erros;
  - revisão: publicar, ocultar, voltar para revisão e link para conferir a página original;
  - **cadastro por link**: cola o link de um evento numa fonte autorizada (com adaptador);
    ele entra em revisão (ou é atualizado, sem duplicar) e abre a edição;
  - **edição** (`/admin/eventos-externos/[id]`): capa, destaque, publicar/ocultar e excluir.
  - **Capa:** cola a URL direta da imagem (com ou sem extensão) ou o link da página do
    evento. Na página, os candidatos vêm dos metadados (`og:image`, `twitter:image`,
    `image_src`) e das imagens da página (inclusive `data-src`/`srcset`); a imagem com o
    nome do evento no `alt` e formato largo ganha dos metadados, logos e perfis. Na
    Duoticket o `og:image` é uma versão quadrada "perfil"; a capa exibida é a "capa" 2:1.
    O admin vê a prévia e confirma; a imagem é baixada de novo, validada pelo conteúdo
    (JPG, PNG ou WebP, dimensões mínimas 200×100, até 5 MB) e **copiada para o
    armazenamento da plataforma**. Sem imagem válida, dá para colar outra URL ou enviar o
    arquivo. A busca usa as mesmas proteções da coleta (só HTTPS, sem IP literal, DNS e
    cada redirecionamento conferidos contra redes internas, tempo e tamanho limitados),
    mas para qualquer host público. O cabeçalho `Accept` não pede AVIF, porque CDNs com
    negociação (Cloudflare Images) entregariam um formato que não validamos.
  - **Destaque:** só para evento publicado; ocultar ou voltar para revisão tira o
    destaque; excluir tira de tudo. Evento que já aconteceu (dia anterior a hoje) sai
    do destaque sozinho. O carrossel da home mostra até 99 destaques, em ordem
    cronológica.
  - **Importação:** só entram eventos de hoje em diante; os que já aconteceram são
    ignorados e contados na execução ("já aconteceram (ignorados)"). O cadastro por link
    também recusa evento passado.
  - **Limpeza:** na aba Ocultos, "Excluir os que já aconteceram" apaga de vez os ocultos de
    dias anteriores a hoje e as capas copiadas, até 200 por clique. Publicados, em revisão
    e os de hoje em diante não são tocados. Como a importação ignora eventos passados, eles
    não voltam. A exclusão individual também apaga a capa. Capa usada por outro evento fica.
  - **Capa automática ao publicar:** sem capa, publicar busca a imagem 300×300 da página
    original (ou outra quadrada, ou a melhor candidata). Falha não impede a publicação.
  - **Limites de capa (por admin, por hora):** busca manual ("Buscar capa" e "Usar esta
    capa") 150; capa automática ao publicar 500, em orçamento separado. Cada busca baixa a
    página e até 5 imagens de um site público: o limite evita uso em massa do servidor e
    bloqueio pelas fontes. Envio de arquivo não tem esse limite.
  - **Busca pública:** a seção de eventos externos em `/eventos` tem paginação própria
    (`?externos=N`, 12 por página). No admin, cada aba mostra a contagem; em Publicados,
    também destacados e quantos aparecem agora no destaque.
  
  Tudo fica na auditoria.
- **Público:**
  - página `/eventos-externos/[slug]` com texto factual próprio, sem copiar descrição; a
    capa, quando definida pelo admin, vem do armazenamento próprio;
  - busca: os externos entram com os mesmos filtros (data por `startsAt`; preço só quando
    a fonte informou: preço desconhecido nunca entra num filtro de preço; com categoria,
    nenhum entra, porque a fonte não informa). Com resultados nativos, aparecem em "Também
    acontecendo"; sem eles, em "Eventos com ingressos em outros sites";
  - cidades e sugestões: evento externo publicado e visível torna a cidade pública
    (sugestões da busca inteligente, filtro de cidade, `/cidades/[slug]`, "Perto de você"
    na home). Ocultar, excluir, a fonte perder a autorização ou o evento passar fazem a
    cidade sumir de novo se não houver outro evento. A regra fica em
    `src/server/services/external-visibility.ts`, usada por todos;
  - destaques: entram no carrossel da home e na prateleira "Em destaque" da cidade, junto
    dos nativos e ordenados por data; o card destacado leva direto ao link externo pela
    saída `/ir`;
  - saída por `/eventos-externos/[slug]/ir`, que só redireciona para a URL original HTTPS
    de host da fonte.
- **SEO:**
  - indexa só eventos publicados, ativos, futuros e com cidade e UF; o canonical é a
    própria página;
  - entram no sitemap;
  - o JSON-LD `Event` vai sem preço, disponibilidade nem avaliações.
- **Métricas:** `viewCount` (beacon do navegador; respeita "Não rastrear") e
  `outboundClicks` são contadores agregados, sem dado pessoal, como em
  `TrackingLink.clicks`. **Clique de saída não é compra.**

## Operação

1. Rodar `npm run db:deploy`. A migração cria as três fontes; a Duoticket começa
   **pausada**.
2. Em `/admin/eventos-externos`, **Ativar** a Duoticket e usar **Importar agora**, que traz
   até 50 eventos para revisão.
3. Revisar cada evento, conferindo a página original, e **Publicar** ou **Ocultar**.
4. A partir daí, o cron atualiza a cada 6 h.

## Limitações conhecidas

- O parser da Duoticket depende do HTML atual da página (rótulos "DATA" e "LOCAL"). Se a
  página mudar, os eventos falham individualmente e aparecem nos erros da execução; nada é
  apagado.
- A Duoticket não publica preço nem um campo de horário no HTML. Alguns produtores escrevem
  a hora no nome do local ("Sonora Garden | 23h"): `splitVenueTime` separa os dois quando há
  uma única hora, das 6h às 23h59. De madrugada ("01h00") não dá para saber se é a noite da
  data ou a seguinte: o texto fica como veio e o horário, "não informado". "Em breve" e
  "a definir" não viram nome de local.
- A fonte não informa o término: com horário, o evento sai do site 8 h depois do início; sem
  horário, no fim do dia (`externalEventIsCurrent`).
- A home da Duoticket mostra cerca de 100 próximos eventos e é a única listagem usada.
- O DNS é conferido antes da conexão, sem fixar o IP. A lista de hosts limita o alcance.
- Categorias não são importadas, porque a fonte não informa: com filtro de categoria, os
  externos não aparecem.
- Cidades equivalentes: a cidade vem do município do IBGE (nome comparado sem acentos,
  caixa ou espaços extras, sempre na mesma UF). Cidade antiga sem código IBGE com nome
  equivalente na mesma UF é reaproveitada em vez de duplicada.
- A capa não é reprocessada (sem `sharp`): o arquivo validado é guardado como veio.
