# Auditoria de código — TICKET24 (dezembro de 2026)

- **Data:** 02/12/2026
- **Revisor:** `codex-reviewer` (sessão lateral, somente leitura)
- **Repositório:** `octvlx/evento-brasil`
- **Commit auditado:** `origin/main` @ `01b72072` (depois do `git fetch`)
- **Base de comparação:** a rodada anterior (24 e 25/11) auditou até `d529d2ac`. Esta rodada revisou os **41 commits** seguintes (#218 a #265) e reconferiu o núcleo de pagamentos, estoque e check-in.
- **Escopo:** só leitura. Nenhum código, banco ou configuração foi alterado; nenhum `.env` foi lido nem impresso. A produção e o banco de produção não foram consultados.

PRs abertos no momento, citados e **não** auditados: #264 (manifest do check-in, já mesclado durante a auditoria), #265 (UTM de leads e cadastros, já mesclado e incluído na revisão), #260 (carrinho abandonado, rascunho aguardando `db:deploy`), além dos rascunhos #227 e #229.

## Resumo

**Nenhum achado CRÍTICO ou ALTO.** As correções da rodada anterior (#211 a #217) estão no `main` e continuam no lugar:
- conferência da conta recebedora: `payments.ts:275`;
- janela do `ts` do webhook: `mercadopago.ts:324` e `:626`;
- teto por conta no login e no 2FA, alvo admin protegido, horário do check-in offline e IP fixo no SSRF.

Os recursos novos de maior risco foram feitos com cuidado:
- **Mapa de assentos (#234):** ocupação por `UPDATE … WHERE orderItemId IS NULL`, sob a trava do evento, com CHECKs no banco e teste de 6 compradores disputando o mesmo assento.
- **Nova política de taxas (#245, #246):** o razão continua fechando (conferido abaixo).
- **Retenção do valor fixo após 7 dias:** só em pedido do comprador, com o fixo não reembolsável e mais de 7 dias desde o pagamento.

Os pontos que pedem ação estão nas integrações novas: a desconexão do Mercado Pago (#239) e os pixels de anúncio do organizador (#233).

| # | Severidade | Status | Título | Dono |
|---|---|---|---|---|
| M1 | MÉDIO | Confirmado | Depois de desconectar (ou trocar) a conta Mercado Pago, avisos tardios das vendas antigas não são mais processados | `pagamentos-financeiro` |
| M2 | MÉDIO | Confirmado (envio de URL) / Suspeito (coleta automática do Meta) | Pixels do organizador no checkout e no pedido enviam a URL de retorno do Mercado Pago e podem coletar dados da página, contra o que a política de privacidade promete | `paginas-publicas` |
| B1 | BAIXO | Confirmado | `QR_STATIC_ACCEPTED=true` não é recusado em tempo de execução, só no `deploy:check` manual | `check-in` |
| B2 | BAIXO | Confirmado | A portaria de **outro** evento consegue travar o QR da carteira (EB3) de um ingresso | `check-in` |
| B3 | BAIXO | Confirmado | CSP: as origens de anúncio entraram em `script-src` de todas as páginas, inclusive admin, organizador e portaria | `paginas-publicas` |
| B4 | BAIXO | Confirmado | O consentimento de cookies de anúncio vale para todos os organizadores, embora o aviso fale "deste evento" | `paginas-publicas` |
| B5 | BAIXO | Confirmado | Capa do evento aceita qualquer URL externa, carregada direto do navegador do visitante | `area-organizador` |
| B6 | BAIXO | Confirmado | `node-forge` 1.4.3 (GHSA-w73w-hhm4-q25p), via `passkit-generator` | `banco-de-dados`/infra |
| B7 | BAIXO | Confirmado | `Seat.eventId` sem chave estrangeira e sem garantia de coerência com o tipo de ingresso | `banco-de-dados` |

---

## Achados

### M1. MÉDIO (confirmado): avisos tardios perdidos depois de desconectar ou trocar a conta Mercado Pago

**Onde**
- `src/server/payments/mercadopago-oauth.ts:142-157`: os impedimentos de `mercadoPagoDisconnectBlockers` contam só pedidos `PAID` de eventos **que ainda não terminaram** (`event.endsAt > now`). Vendas de eventos encerrados não impedem a desconexão.
- `src/server/payments/mercadopago-oauth.ts:183`: a desconexão apaga os tokens e grava `revokedAt`.
- `src/server/payments/mercadopago-oauth.ts:196-198` (`getMercadoPagoAccessTokenForUser`, exige `revokedAt: null`) e `:121` (`getMercadoPagoAccessToken` recusa conta revogada). Todo aviso, consulta ou reconciliação de pagamento da organização passa por um dos dois.
- `src/server/payments/mercadopago-oauth.ts:77`: reconectar grava o `mercadoPagoUserId` da **nova** conta por cima do anterior.
- `src/server/payments/mercadopago.ts:678-681` (`receivingAccountId`) e `src/server/services/payments.ts:275`: a conferência da conta recebedora compara com a conta **atual** da organização, não com a conta que recebeu aquele pagamento.

**Reprodução**
1. Uma organização vende ingressos de um evento que já aconteceu e desconecta a conta Mercado Pago. Nada impede, porque o evento terminou.
2. Dias depois, um comprador abre uma contestação (chargeback) no cartão, ou o organizador devolve um pagamento direto pelo painel do Mercado Pago.
3. O aviso chega, mas a consulta autoritativa ao provedor é recusada (conta revogada). O pedido continua `PAID` e o razão não recebe a partida `CHARGEBACK`/`REFUND`.
4. Variante: se a organização reconectar **outra** conta, a consulta usa o token novo, que não enxerga o pagamento antigo. Mesmo que enxergasse, a conferência de `collector_id` registraria `payment.collector_mismatch` e recusaria a atualização.

**Impacto:** o razão e os relatórios divergem do dinheiro real e o chargeback fica sem registro, sem alerta específico. Não há emissão indevida de ingresso; o evento já passou.

**Correção recomendada**
1. Guardar no `Payment`, na confirmação, a conta que recebeu (`collectorAccountId`) e comparar com ela em `applyPaymentSnapshot`, em vez da conta atual da organização.
2. Estender os impedimentos da desconexão: pedidos pagos nos últimos 180 dias (prazo típico de contestação de cartão) ou, no mínimo, qualquer pedido `PAID` com cartão nesse prazo. Outra opção é manter a desconexão e guardar o token só para leitura (consulta e reconciliação, nunca cobrança) até o prazo vencer.
3. Quando chegar um aviso de conta revogada ou de collector divergente, gerar um alerta operacional (`ops-health`), não só o log.
4. Teste sugerido: pedido pago, evento encerrado, desconexão, depois um aviso de chargeback. O esperado é o pedido ir para `CHARGED_BACK` ou um alerta ser aberto.

### M2. MÉDIO: pixels do organizador no checkout e no pedido

**Onde**
- `src/app/checkout/[orderId]/page.tsx:59` e `src/app/pedido/[orderId]/page.tsx:92-94` carregam `AdTracking` (Meta Pixel, GA4 e Google Ads) depois do aceite.
- `src/features/tracking/ad-tracking.tsx:60-75`: `fbevents.js` e `gtag.js` rodam na mesma origem, com acesso ao DOM inteiro.
- `src/server/payments/mercadopago.ts:395-421`: o retorno do Checkout Pro é `/pedido/<orderId>`, e o Mercado Pago acrescenta `collection_id`, `payment_id`, `external_reference` (= nosso `Payment.id`), `preference_id`, `merchant_order_id` e outros parâmetros.
- `src/content/legal/privacy.ts:65` afirma: "Não enviamos seu nome, e-mail, telefone ou CPF."

**Confirmado:** o Meta Pixel (parâmetro `dl`) e o gtag (`page_location`) enviam a URL completa da página. Na volta do pagamento, isso entrega a Meta e Google o id do pedido, os ids do pagamento no Mercado Pago e o nosso `Payment.id`. O `Payment.id` era a peça usada no ataque corrigido no #211. Hoje ele está mitigado pela conferência de `collector_id`, mas não deveria sair do site.

**Suspeito:** o Meta Pixel tem "correspondência avançada automática" e "eventos automáticos" (cliques e texto de botões). Os dois são ligados ou desligados pelo **organizador** no Gerenciador de Eventos, fora do nosso controle. Ligados, o `fbevents.js` lê campos de formulário (e-mail e telefone, com hash) e textos da página. A página do pedido mostra o nome dos titulares (`page.tsx:211`). Não verifiquei com um pixel real.

**Correção recomendada**
1. Antes de `fbq("init", id)`, chamar `fbq("set", "autoConfig", false, id)` e iniciar sem correspondência avançada.
2. Não carregar os pixels na página do pedido enquanto a URL tiver os parâmetros do Mercado Pago. Basta limpar a query com `history.replaceState` antes de carregar, ou passar `page_location`/`dl` sem query.
3. Avaliar medir a compra pelo servidor (Conversions API/Measurement Protocol, só com valor e id do evento) e tirar o script de terceiros do checkout.
4. Teste com o Meta Pixel Helper e com a aba de rede: nenhum parâmetro do Mercado Pago e nenhum dado de formulário saindo.

### B1. BAIXO (confirmado): QR fixo pode ser ligado em produção por variável de ambiente

**Onde:** `src/server/env.ts:23` aceita `QR_STATIC_ACCEPTED=true` em qualquer ambiente. `src/server/services/checkin.ts:74` lê `process.env` direto. A recusa existe só em `src/lib/production-check.ts:103`, usado pelo script manual `npm run deploy:check`, e não roda no build nem na inicialização. Para comparar: `PAYMENT_PROVIDER=simulated` é recusado pelo próprio `env()` em produção (`env.ts:160`).

**Reprodução:** definir `QR_STATIC_ACCEPTED=true` no projeto da Vercel e publicar. A portaria passa a aceitar QR de PDF, print e carteira, contra a regra de que só o QR dinâmico vale.

**Correção:** na validação de `env.ts`, recusar `QR_STATIC_ACCEPTED=true` quando `isLiveProduction()` for verdadeiro, como já acontece com o simulador. Em `staticQrAccepted()`, devolver `false` em produção independentemente da variável.

### B2. BAIXO (confirmado): portaria de outro evento trava o QR da carteira

**Onde:** `src/server/services/checkin.ts:217`: `recordWalletTotpFailure` conta a falha **antes** de conferir se o ingresso é do evento da leitura (`:261`). A trava (`:210-213`) vale para qualquer evento.

**Reprodução:** um membro de portaria de qualquer evento (por exemplo, de um evento criado pelo próprio organizador) lê 10 vezes um payload EB3 com o código de um ingresso de **outra** organização e um TOTP errado. O QR da carteira desse ingresso fica bloqueado por 15 minutos. É preciso conhecer o código do ingresso, e o QR do celular (EB2) continua valendo.

**Correção:** só chamar `recordWalletTotpFailure` quando `found.eventId === eventId`. Leitura de ingresso de outro evento já resulta em `WRONG_EVENT` ou `INVALID` sem revelar o titular.

### B3. BAIXO (confirmado): CSP global ampliada para scripts de anúncio

**Onde:** `next.config.ts:12-21`: `connect.facebook.net` e `www.googletagmanager.com` entraram em `script-src`, e as origens de medição em `connect-src`/`frame-src`, para **todas** as rotas, inclusive `/admin`, `/organizador`, `/check-in` e `/minha-conta`.

**Contexto:** em 25/11, o `'unsafe-inline'` foi mantido como risco aceito, "a rever se entrar script de terceiros". Essa condição aconteceu com o #233. Hoje o efeito prático é pequeno, porque `'unsafe-inline'` já libera script inline. Ainda assim, `googletagmanager.com` serve contêineres GTM arbitrários e amplia o que um XSS conseguiria carregar e exfiltrar.

**Correção:** manter a CSP com as origens de anúncio só nas rotas que usam medição (`/eventos/[slug]`, `/checkout/[orderId]`, `/pedido/[orderId]`) e servir uma CSP sem elas nas áreas autenticadas (cabeçalhos por `source` em `next.config.ts`). Registrar a revisão da decisão de 25/11.

### B4. BAIXO (confirmado): consentimento único para todos os organizadores

**Onde:** `src/features/tracking/ad-tracking.tsx` (`writeConsent`): o cookie de escolha é global e dura 6 meses. O aviso diz "O organizador **deste** evento usa ferramentas de medição", mas o "Aceitar" passa a carregar os pixels de **qualquer** outro organizador, sem novo aviso.

**Correção:** guardar o consentimento por organização (ou por conjunto de IDs) ou reescrever o aviso e a política para dizer que a escolha vale para todos os eventos. A LGPD (art. 8º, §4º) considera nulas as autorizações genéricas.

### B5. BAIXO (confirmado): capa do evento com URL externa livre

**Onde:** `src/features/schemas.ts:227` (`coverImageUrl: z.string().trim().optional()`, sem formato) e `src/components/site/event-cover.tsx:46` e `:74` (`unoptimized` para `http(s)://`): o navegador do visitante busca a imagem direto no host informado. `mapImageUrl` (`schemas.ts:229-233`) aceita qualquer `https://`. A imagem de compartilhamento já se protege disso (`src/server/og/event-share.ts`, que só lê do armazenamento próprio).

**Impacto:** um organizador consegue registrar o IP e o user-agent de cada visitante da página do evento (pixel de rastreamento fora do consentimento) e trocar a imagem depois da moderação.

**Correção:** aceitar só `/uploads/…` ou o `OBJECT_STORAGE_PUBLIC_URL`, como já faz a imagem de compartilhamento, e no admin manter a importação de eventos externos pelo download já existente.

### B6. BAIXO (confirmado): `node-forge` com alerta baixo

`npm audit --omit=dev` acusa **1 vulnerabilidade baixa**: `node-forge` ≤ 1.4.3 (GHSA-w73w-hhm4-q25p, chaves RSA multi-primo), trazido por `passkit-generator@3.7.0` (assinatura do Apple Wallet). A chave de assinatura da Apple é RSA comum de dois primos, então o risco prático é baixo. A CI usa `--audit-level=moderate` e não acusa alerta baixo.

**Correção:** `npm audit fix` ou `overrides` para a versão corrigida do `node-forge`, num PR próprio, rodando os testes do Wallet.

### B7. BAIXO (confirmado): integridade do mapa de assentos no banco

**Onde:** `prisma/migrations/20261126120000_seat_map/migration.sql`: `Seat.eventId` não tem `FOREIGN KEY` para `Event`, e nada no banco garante que `Seat.eventId` seja o evento do `TicketType`. Hoje o código sempre grava os dois juntos (`seats.ts:110-113`), mas um script ou import futuro pode gravar errado e o índice `Seat_eventId_idx` passaria a mentir.

**Observação:** as migrações `20261126120000_event_ad_tracking` e `20261126120000_seat_map` têm o mesmo carimbo. A ordem é determinística (por nome) e as duas são independentes, mas vale evitar.

**Correção:** numa migração aditiva, criar a FK `Seat.eventId → Event.id` (`ON DELETE CASCADE`). Opcionalmente, trocar `eventId` por uma FK composta (`ticketTypeId`, `eventId`) com `UNIQUE (id, eventId)` em `TicketType`. Dono: `banco-de-dados`.

---

## Riscos suspeitos e observações (sem ação imediata)

- **I1. Lead de produtor (#258):** se o cabeçalho de IP faltar, todos caem na chave `producer-lead:sem-ip` e dividem o limite de 5 por hora (`producer-leads.ts:82`). Na Vercel o IP sempre vem, então só afeta outros ambientes. O assunto do e-mail leva o nome livre; o envio é por API, e não encontrei injeção de cabeçalho.
- **I2. Retenção do fixo:** o prazo de 7 dias conta de `paidAt` (`refunds.ts:198-204`). Se o evento acontecer antes disso, o comprador ainda recebe o fixo de volta num pedido feito por ele. Está de acordo com a política, mas vale confirmar com o jurídico se é a leitura desejada do CDC art. 49.
- **I3. Assentos e reembolso:** reembolso não devolve o assento nem o estoque (`quantitySold` não diminui, e o `Seat` continua ocupado). Os dois ficam coerentes entre si e não há venda acima da capacidade. É uma decisão de produto revender assento reembolsado.
- **I4. Desconexão sem revogação no provedor:** o token é apagado localmente; o Mercado Pago não documenta a revogação pela aplicação. A tela orienta o vendedor a remover a permissão, o que está correto e documentado no código.
- **I5. CSP `'unsafe-inline'`, enumeração no cadastro e HSTS sem preload:** decisões já registradas em 25/11, sem mudança, exceto o ponto B3.

## Verificado nesta rodada, sem achados

**Taxas (#245 e #246)**
- `computeFees` passou a cobrar o fixo sempre do comprador (`serviceFee = commission − percentual descontado do organizador`).
- Razão da venda (`ledger.ts:78-95`): `CUSTOMER_FUNDS` (total) = `ORGANIZER_PAYABLE` (total − comissão) + `PLATFORM_COMMISSION` (percentual) + `PLATFORM_SERVICE_FEE` (fixo, e o percentual com bearer BUYER). Fecha nos dois modos de bearer.
- O `marketplace_fee` enviado ao Mercado Pago é `commissionCents + feeRecoveryCents` (`payments.ts:102`) e inclui o fixo.
- A meia-entrada paga o fixo inteiro; a trava de repasse negativo continua.

**Reembolso com retenção do fixo** (`refunds.ts:182-204` e `ledger.ts:205-240`)
- O fixo só é retido em `CUSTOMER_REQUEST`, com regra não reembolsável e mais de 7 dias desde o pagamento, e nunca zera o reembolso.
- O valor retido sai primeiro da taxa de serviço.
- O acerto do split vira saldo devedor do organizador (`postSplitTrueUp`), compensado nas próximas cobranças sob trava consultiva por organização.

**Estoque e assentos**
- A reserva do assento é atômica: `claimSeatsTx`, `updateMany … orderItemId: null, blocked: false` e `count === 1`, sob a trava do evento.
- Assento de outro tipo é recusado.
- Assentos repetidos no pedido são recusados.
- Reserva vencida é liberada antes de nova reserva (`orders.ts:118-121`).
- O pagamento tardio retoma os mesmos assentos, ou reembolsa.
- CHECKs no banco: ocupação completa, assento bloqueado nunca ocupado e `UNIQUE (orderItemId, sequence)`.
- O mapa público não revela comprador.

**Check-in**
- A transição continua atômica e o QR fixo continua recusado por padrão.
- O assento só aparece para ingressos do próprio evento.
- A trava do EB3 é por ingresso e vira alerta.

**Mercado Pago (#263)**
- Os novos diagnósticos registram só nomes de parâmetros e etapas (`webhookShape`, `lookupFailure`), sem valores, ids do provedor ou assinatura.
- `PaymentNotYetFoundError` só adia a conclusão do checkout abandonado.

**Desconexão do Mercado Pago (#239)**
- Exige `org:manage` (dono com 2FA) e confirmação de senha.
- A permissão é conferida de novo sob a trava da organização.
- Fica bloqueada com pendências e é auditada.

**Cron (#224, #226, #237)**
- Continua protegido por `CRON_SECRET` em tempo constante.
- O lembrete só vai para ingressos válidos, uma vez por início do evento (dedupe), e vence no início.
- Os alertas de segurança só levam contagens.

**Imagem de compartilhamento (#230)**
- Só lê do armazenamento próprio.
- `readLocalUpload` impede sair da pasta (`path.join` + prefixo).
- `redirect: "error"` com tempo limite e limite de tamanho.

**Captação e UTM (#258 e #265)**
- Consentimento obrigatório e campo-isca.
- Nenhuma tabela com os contatos: a mensagem vai cifrada na fila de e-mail.
- Texto escapado no HTML.
- O cookie de origem é `httpOnly`, separado do de vendas, e guarda só UTMs.

**Migrações novas**
- `event_reminder`, `event_ad_tracking` e `seat_map` só acrescentam colunas e tabelas. Nenhum `DROP`, `RENAME` ou `NOT NULL` sem padrão em tabela existente.
- `prisma validate` passou.

**Segredos**
- Nenhum valor de `.env` no repositório nem no diff auditado.

## Verificação

Executado no worktree limpo de `origin/main` @ `01b72072`, depois de `npm ci`, `prisma generate` com URL fictícia e `next typegen`:

| Checagem | Comando | Resultado |
|---|---|---|
| TypeScript | `npx tsc --noEmit` | ✅ sem erros |
| ESLint | `npx eslint .` | ✅ sem erros nem avisos |
| Testes unitários | `npx vitest run tests/unit` | ✅ 72 arquivos, **568/568** passaram |
| Dependências de produção | `npm audit --omit=dev` | ⚠️ 1 baixa (`node-forge`, B6) |
| Todas as dependências | `npm audit` | ⚠️ a mesma 1 baixa |
| Schema | `npx prisma validate` | ✅ válido |
| CI do `main` | GitHub Actions em `01b72072` | ✅ success (lint, typecheck, unit, integração, migrate, build, E2E) |

**Não executados localmente:** testes de integração e E2E, porque precisam de Postgres descartável. O CI os roda e passou no commit auditado. Também não houve teste dinâmico (ataques em localhost) nesta rodada; o último foi em 25/11.

## Integração entre agentes

- **`pagamentos-financeiro` ↔ `area-organizador`:** a desconexão (M1) é do organizador, mas quebra o contrato da reconciliação, que assume que a conta da organização é a que recebeu cada pagamento antigo. Precisa de acordo entre os dois.
- **`paginas-publicas` ↔ jurídico:** a política de privacidade (`privacy.ts:65`) promete mais do que o código garante com os pixels (M2 e B4).
- **`banco-de-dados`:** a FK de `Seat.eventId` (B7) é aditiva e não afeta dados existentes.
- **Simulador e textos de taxas** (`payout-simulator.tsx`, home, `/publique-seu-evento`, `ticket-types-manager.tsx`): todos usam `computeFees`, então a regra exibida é a mesma do checkout.

## Decisão

**CHANGES REQUESTED (recomendado), sem bloqueio de produção.** Não há defeito crítico ou alto. M1 e M2 merecem PR antes de crescer o volume de organizadores com eventos encerrados e de pixels configurados. Esta revisão não autoriza merge.

## As 5 correções mais urgentes

1. **M1:** guardar a conta recebedora em cada `Payment` e conferir contra ela, e não deixar desconectar com vendas de cartão nos últimos 180 dias, ou manter um token só de leitura. Sem isso, chargebacks pós-desconexão somem do razão.
2. **M2:** tirar os parâmetros do Mercado Pago da URL antes de carregar os pixels, desligar `autoConfig` e a correspondência avançada do Meta, e ajustar `privacy.ts` ao que é de fato enviado.
3. **B1:** recusar `QR_STATIC_ACCEPTED=true` em produção no próprio `env.ts`, para a regra "só QR dinâmico" não depender de um script manual.
4. **B3 + B4:** CSP sem origens de anúncio nas áreas autenticadas e consentimento por organizador (ou texto que diga que vale para todos).
5. **B2:** contar falhas do QR da carteira só quando a leitura é do próprio evento.
