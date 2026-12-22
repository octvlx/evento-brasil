# Check-in — inventário e dependências

Responsável: agente `check-in`. Última revisão: Fase 4 do Decreto 13.108/2026 —
página do ingresso e PDF com transferência e identificação do organizador (L10b),
página de aceite, portaria com "ingresso transferido" e `ticketsHeldByAccount` real.

## O que existe

| Funcionalidade | Onde | Estado |
| --- | --- | --- |
| Lista de eventos para check-in (PUBLISHED/COMPLETED até 12h após o término; OWNER/ADMIN/EVENT_MANAGER da organização ou CHECKIN_STAFF atribuído) | `/check-in`, `checkinEvents` em `src/app/check-in/page.tsx` | Pronto |
| Leitor com câmera (`jsqr`, 5 quadros/s, câmera traseira) e entrada manual; resposta verde/âmbar/vermelho, vibração, contadores | `/check-in/[eventId]`, `src/features/checkin/scanner.tsx` | Pronto |
| Server Action com limite de 120 leituras/min por operador e payload truncado em 200 caracteres | `src/features/checkin/actions.ts` | Pronto |
| Validação online atômica, seis resultados, toda leitura registrada em `TicketCheckin` | `checkInTicket` em `src/server/services/checkin.ts` | Pronto |
| Aviso "Meia-entrada — exigir documento comprobatório" ao admitir ou reportar DUPLICATE de ingresso `HALF_PRICE` (faixa preta/amarela, 2,2 s na tela — demais leituras 1,5 s; câmera e entrada manual). `ticketKind` nunca é devolvido para ingresso de outra organização (Decreto 13.108/2026, L7a) | `scanner.tsx`, `ticket.ticketKind` em `checkInTicket` | Pronto |
| Histórico de leituras (equipe vê só as próprias; organizador vê todas) | `checkinHistory`, seção "Últimas leituras" (15 itens) | Pronto |
| Permissões da portaria | `resolveCheckinAccess` em `src/server/auth/permissions.ts`; atribuição em `assignStaffToEvent` (área organizador). Organização suspensa: leitor, entrada sem QR e lista offline continuam (`door`) até o evento ser cancelado; relatório, exportação e divergências ficam bloqueados; organização excluída bloqueia tudo | Pronto |
| Formato do QR `EB1:<código 10 Crockford>:<token 256 bits base64url>` e emissão idempotente | `qrPayload`/`parseQrPayload`/`issueTicketsTx` em `src/server/services/tickets.ts` (área financeiro) | Pronto |
| Visualização do ingresso (QR só se VALID; "já utilizado"/"cancelado" nos demais; aviso de pagamento simulado e meia-entrada) | `/ingressos/[code]`, lista em `/meus-ingressos` | Pronto |
| PDF A5 por ingresso com QR (não gera para REVOKED: 410); faixa amarela "Meia-entrada: apresente o documento comprobatório" quando `kind` = HALF_PRICE — no download; o anexo do e-mail só terá o aviso quando `loadPdfTickets` (`notifications.ts`, financeiro) passar `kind` | `src/server/tickets/pdf.ts`, `/api/tickets/[code]/pdf`, anexo do e-mail em `notifications.ts` | Pronto (e-mail pendente) |
| Transferência de titularidade (R6): pedido pelo titular, aceite/recusa pelo destinatário logado com o e-mail indicado, cancelamento, expiração no cron; novo QR no aceite; histórico imutável | `src/server/services/transfers.ts`, `src/features/checkin/transfer-actions.ts` | Pronto |
| Página de aceite com estados: link inválido, convite expirado, já aceito (pelo próprio usuário → "Ver meu ingresso"; por outro → "link já utilizado"), cancelado/recusado, conta errada (e-mail mascarado + "Sair desta conta"), enviado por você, ingresso não transferível (motivo de `transferBlockedReason`), sucesso | `/transferencia/[token]`, `transfer-response.tsx` | Pronto |
| Página do ingresso: "Transferir ingresso" (só se transferível e sem pedido pendente) → `/meus-ingressos?transferir=<código>` (formulário de `paginas-publicas`); aviso de pendente (para quem, validade, link para cancelar), "Recebido por transferência de X" + QR novo; quem transferiu vê "Você transferiu este ingresso" (sem QR) em vez de 404 | `/ingressos/[code]` | Pronto (formulário em `/meus-ingressos` é de `paginas-publicas`) |
| Organizador responsável (L10b) na página e no PDF do ingresso: razão social + CNPJ (PJ) ou só o nome (PF, nunca CPF), da verificação APROVADA mais recente; sem verificação, o nome público | `src/server/tickets/organizer-identity.ts` (`organizerIdentities`, `organizerIdentityLine`), rotas de PDF | Pronto (anexo do e-mail mostra o nome público até `notifications.ts` passar `organizerIdentity`) |
| Portaria: "Ingresso transferido — titular atual: …" quando o ingresso teve transferência aceita; QR anterior à transferência → INVALID com "QR SUBSTITUÍDO — ingresso transferido" e o titular atual. Só para a organização do evento (privacidade do PR #18) | `checkInTicket` (`ticket.transferred`, `ticket.qrReplaced`), `scanner.tsx` | Pronto |
| Acesso ao ingresso pelo **titular atual** (`holderUserId`): `/ingressos/[code]`, `/meus-ingressos`, PDF e carteiras por ingresso; PDF/Google Wallet do pedido e e-mail de compra só com os ingressos que o comprador ainda tem | páginas e rotas em `src/app/`, `loadPdfTickets({ holderUserId })` | Pronto |

### Como as garantias são obtidas

- **Credencial do QR:** o código (10 caracteres, 50 bits) é aleatório e o token
  é `HMAC(QR_TOKEN_SECRET, código, versão)` (`ticketQrToken` em `tickets.ts`). O
  token **não fica no banco**: a página, o PDF, as carteiras e o e-mail o recalculam.
  O banco guarda só o SHA-256 (`validationTokenHash @unique`), usado na busca e na
  lista offline; o código precisa bater. A transferência aceita sobe `tokenVersion`
  e o QR anterior deixa de valer. Ingressos emitidos antes da mudança (versão 0)
  mantêm o QR já enviado: o token aleatório fica em `legacyValidationToken` até o
  check-in ou a transferência, que o apagam.
- **Atomicidade:** uma única transação `ReadCommitted` trava o evento e o pedido
  com `FOR KEY SHARE`, na mesma ordem usada por cancelamento, reembolso e
  chargeback (Event → Order → ingressos), e só então faz
  `UPDATE … WHERE status = 'VALID'`. A gravação em `TicketCheckin` acontece na
  mesma transação: se ela falhar, o ingresso continua VALID.
- **Idempotência/duplicidade:** uma segunda leitura cai em `count = 0` e reporta
  DUPLICATE com o horário original. Leituras simultâneas admitem exatamente uma.
- **Revogados/reembolsados:** o financeiro revoga o ingresso já na solicitação do
  reembolso, sob trava (PR #6). Como o check-in espera essa trava, a leitura vê
  REVOKED ou admite antes, e nunca os dois. O cancelamento do evento resulta em
  EVENT_NOT_ACTIVE.
- **Escopo da equipe:** CHECKIN_STAFF só acessa eventos com
  `EventStaffAssignment`; quem não é membro da organização recebe FORBIDDEN.
- **Evento errado:** se o ingresso é da mesma organização, a leitura é vinculada
  ao ingresso e mostra o titular. Se é de **outra** organização, a leitura é
  registrada sem `ticketId` e não mostra nenhum dado do ingresso.

### Cobertura de testes

- `tests/integration/e-f-checkin.test.ts`: admissão única e duplicidade; 8
  leituras simultâneas; rollback quando a gravação do registro falha;
  cancelamento e chargeback concorrentes com leituras (sem deadlock); evento
  errado, revogado e QR forjado/misturado; evento errado de outra organização;
  escopo da equipe; histórico por papel; evento cancelado.
- `tests/integration/g-h-refund-cancellation.test.ts` e
  `l-financial-integrity.test.ts`: reembolso × check-in (área financeiro).
- `tests/unit/domain-rules.test.ts`: `parseQrPayload`/`qrPayload`.
- `tests/e2e/purchase-checkin.spec.ts`: compra com PIX simulado → QR → entrada
  liberada → leitura duplicada → comprador vê o ingresso como utilizado.
- `tests/integration/z-ticket-transfer.test.ts` (Fase 4): limite no aceite por
  `ticketsHeldByAccount`; convite vencido não bloqueia novo pedido; portaria com
  "transferido"/QR substituído só para a mesma organização.
- `tests/integration/z-ticket-organizer-identity.test.ts`: L10b (PJ com CNPJ, PF sem
  CPF, documento ilegível) e renderização do PDF.
- `tests/e2e/ticket-transfer.spec.ts` (só no e2e isolado): estados da página de aceite,
  botão "Transferir", pendente, recebido e "Você transferiu".
- **Sem teste:** janela de 12h após o término (COMPLETED); listagem
  `/check-in` por papel; e2e de REVOKED/WRONG_EVENT; o
  limite de leituras por operador.

## Transferência de titularidade (T-TRANSF) — contrato para a Fase 4

Serviço: `src/server/services/transfers.ts`. Server Actions (todas devolvem
`ActionResult`, mensagens em pt-BR): `src/features/checkin/transfer-actions.ts`.

| Ação | Quem | Efeito |
| --- | --- | --- |
| `requestTransferAction(ticketId, { toEmail, toName })` → `{ transferId, expiresAt }` | titular atual (`holderUserId`) | Cria `TicketTransfer` PENDING e envia o convite por e-mail. Limite de 10 pedidos/h por conta. |
| `acceptTransferAction(token)` → `{ ticketCode }` | conta logada com o e-mail `toEmail` | Novo titular (`holderUserId`, `holderName` = nome indicado, `holderEmail` = e-mail da conta) e **nova versão do token do QR** (`tokenVersion` + 1): QR, PDF e passes anteriores deixam de valer. E-mail aos dois. |
| `declineTransferAction(token)` | destinatário | CANCELLED, `decidedById` = destinatário, motivo "Recusada pelo destinatário". |
| `cancelTransferAction(transferId)` | quem pediu | CANCELLED, motivo "Cancelada pelo titular". |
| `expireTicketTransfers(db)` | cron (`/api/cron/maintenance`) | PENDING vencidas → EXPIRED (`decidedById` nulo). Um novo `requestTransfer` também expira, sob a trava do ingresso, o convite vencido daquele ingresso que o cron ainda não pegou. |

Leituras para as telas: `listMyTransfers(db, actor)` → `{ sent, received }`
(enviadas pela conta; recebidas pela conta ou pendentes para o e-mail dela) e
`findTransferByToken(db, token)` (página de aceite). Erros: `NOT_FOUND`
(ingresso/transferência inexistente ou de outra pessoa), `FORBIDDEN` (e-mail não
confere), `VALIDATION`, `CONFLICT` (já há uma pendente), `LIMIT_EXCEEDED`
(limite por ingresso ou por conta), `INVALID_STATE` (ingresso usado/revogado,
pedido não pago ou com reembolso, evento inativo/iniciado, transferência já
decidida ou expirada).

O link do e-mail é `${APP_URL}/transferencia/<token>` (token de 256 bits; o banco
guarda só o HMAC). A página (check-in) cobre todos os estados (ver tabela acima).
Com `paginas-publicas` (Fase 4): o botão "Transferir ingresso" de `/ingressos/[code]`
leva a `/meus-ingressos?transferir=<código>`, onde fica o formulário e a lista de
enviadas/recebidas com "Cancelar"; o link do comprador para um ingresso que ele
transferiu agora abre o aviso "Você transferiu este ingresso" em vez de 404.

Leituras para telas: `transferBlockedReason(ticket, now)` (mesma regra do serviço;
a tela só esconde o botão, o serviço reconfere sob as travas) e
`DECLINED_BY_RECIPIENT` (motivo da recusa).

**Política de transferência por evento:**

A transferência é gratuita. Por padrão, pedido e aceite devem ocorrer **antes
do corte de 24 horas para o início do evento**, com no máximo **uma** transferência
aceita por ingresso e sem devolução a um titular anterior. O instante exato do
corte já está encerrado. O organizador pode configurar `transferDeadlineHours`
(0–8760; 0 permite até antes do início), `transferMaxTransfers` (1–10) e
`transferAllowReturn` (padrão false). Permitir devolução exige limite mínimo 2.
Uma devolução permitida é uma nova transferência solicitada pelo titular atual,
aceita pelo destinatário e contabilizada no limite; nunca desfaz unilateralmente
um aceite nem reutiliza um QR antigo. Convites ainda pendentes podem ser
cancelados ou recusados.

O convite vale até 48 horas, limitado pelo corte do evento. Pedido e aceite
revalidam a política atual e o relógio depois das travas. O cron e as telas usam
o corte efetivo, inclusive para convites antigos e eventos remarcados. Aceites
anteriores permanecem no histórico imutável mesmo que excedam o novo padrão.
Pedido e aceite exigem ingresso VALID, pedido PAID e evento PUBLISHED.
Com ingressos vendidos ou reservados, o organizador só pode flexibilizar a
política; a mudança é auditada. Os padrões são decisões do produto, não uma
alegação de prazo legal obrigatório.

O limite por conta do evento
(`Event.maxTicketsPerAccount`) vale no aceite, pelo contrato (a): usa
`ticketsHeldByAccount` de `orders.ts` (ingressos VALID/CHECKED_IN em mãos +
pedidos PENDING_PAYMENT não vencidos), sob a mesma trava do evento do `createOrder`. O reembolso
continua do pedido e vai ao pagador original (D7 provisório), revogando também o
ingresso transferido.

**Concorrência.** Aceite trava Event (`FOR UPDATE`, como `createOrder`) → Order
(`FOR KEY SHARE`) → ingresso → transferência; o check-in segura o Event com
`FOR KEY SHARE`, então uma leitura vê o QR antigo ou o novo, nunca os dois. O
check-in também exige o token no `UPDATE … WHERE status = 'VALID'` (defesa
extra). Reembolso trava Event/Order com `FOR UPDATE` e revoga sob a trava:
o aceite que chega depois recusa; o que chega antes muda o titular e o reembolso
revoga em seguida. Testes: `tests/integration/z-ticket-transfer.test.ts`.

**Histórico.** `TicketTransfer` é imutável depois de decidida e não pode ser
apagada (gatilho `TicketTransfer_append_only`); guarda remetente, destinatário,
hash do QR invalidado, datas, IP e agente. Auditoria: `ticket.transfer.requested`,
`.accepted`, `.cancelled`, `.declined`.

**Limitações.** Não há verificação de e-mail na conta: quem se cadastrar com o
e-mail indicado pode aceitar. Os e-mails da transferência são enviados fora da
transação e não são reenviados se falharem.

## QR dinâmico (anti-print)

Um site não consegue bloquear print nem captura de tela; em vez disso, o print fica inútil.
- **Formato EB2** (`src/lib/qr-payload.ts`): `EB2:<código>:<passo>:<assinatura>`.
  - `passo` = `floor(hora / 30 s)`.
  - A assinatura é ECDSA P-256 de `eb2:<código>:<passo>` (IEEE P1363, base64url).
- **Chave por ingresso** (`deriveTicketSigningKey` em `crypto.ts`): derivada de `QR_TOKEN_SECRET` + código + `tokenVersion`, sem nada guardado no banco. A transferência aceita sobe a versão e troca a chave.
  - **Privada (`d`):** só vai para a página do próprio titular (`ticketSigningJwk`).
  - **Pública (`x`,`y`):** vai para a portaria e a lista offline. Não permite gerar QR, então um aparelho perdido não forja entradas.
- **Celular** (`DynamicTicketQr`):
  - assina com WebCrypto e troca o QR a cada passo, com o relógio corrigido pela hora do servidor no carregamento;
  - mostra relógio ao vivo, anel animado e contagem para o próximo QR;
  - borra o QR quando a página perde o foco (inclui a miniatura do alternador de apps);
  - não imprime o QR.
- **Portaria online** (`checkInTicket`):
  - assinatura da versão atual e passo dentro de ±`QR_STEP_TOLERANCE` (2) → segue o fluxo normal;
  - assinatura certa fora do prazo → INVALID "QR EXPIRADO (print ou foto)";
  - assinatura de versão anterior → "QR SUBSTITUÍDO".
- **Portaria offline:** confere com a chave pública da lista e o relógio do aparelho. Na sincronização, o servidor confere o passo contra `scannedAt`.
- **QR fixo (EB1):** PDF, carteira e prints antigos. Recusado com "QR FIXO … não vale" nos eventos de QR dinâmico (padrão). Vale nos eventos em que o organizador escolheu "PDF com QR fixo" (`Event.qrMode = STATIC`, `eventAcceptsStaticQr`), online e na lista offline (`staticAccepted` por evento).
- **PDF, Apple Wallet e Google Wallet:** viram comprovantes, sem código de barras, com a explicação. O e-mail de entrega também explica.
- **Limites:**
  - um print vale por até ~90 s (tolerância);
  - o titular pode compartilhar o acesso à conta, que é o mesmo risco de transferir;
  - um aparelho offline com hora errada pode recusar QRs válidos ou aceitar um print recente.

**Decisão (22/11/2026): só o QR dinâmico vale.** Não há transição: PDF, carteira e print nunca entram.

**Revisão (21/12/2026): modo do QR por evento.** O organizador escolhe, ao criar ou editar o evento (etapa 5 do assistente):
- `DYNAMIC` (padrão): como acima.
- `STATIC`: o PDF leva o QR EB1 de uso único ("INGRESSO — VALE NA ENTRADA"); a página do ingresso avisa; o QR dinâmico continua valendo. Com vendas ou reservas, o evento pode ir de `DYNAMIC` para `STATIC`, mas não voltar (`qrModeChangeError` em `src/lib/qr-mode.ts`), porque PDFs impressos deixariam de valer. Mudanças auditadas em `entryPolicy`.
- `QR_STATIC_ACCEPTED` (global) continua `false` em produção; o modo é por evento.

**Entrada sem QR** (`searchManualCheckin`, `manualCheckIn` em `checkin.ts`; painel `features/checkin/manual-checkin.tsx`):
- Para quem está sem celular ou sem bateria. Só online (a lista offline não tem nomes).
- Dono, administradores e gerentes do evento sempre podem; a equipe de portaria só com `Event.manualCheckinByStaff`.
- Busca por nome, e-mail ou código (mín. 3 caracteres, até 10 resultados, só do evento, e-mail parcialmente oculto); limites de 30 buscas e 20 entradas por minuto por operador.
- Exige "Conferi o documento" e um motivo (`ManualCheckinReason`). Mesmas travas e transição atômica `VALID → CHECKED_IN` da leitura do QR: QR e entrada manual simultâneos dão uma só entrada.
- Registro em `TicketCheckin` com `method = MANUAL` e `manualReason` (CHECK no banco: motivo só e sempre na entrada manual) e auditoria `checkin.manual_admitted`. Histórico: filtro "Entrada sem QR" (`origem=manual`) e colunas "Entrada" e "Motivo (sem QR)" no CSV.
- **Bloqueio no deploy:** `npm run deploy:check` falha se `QR_STATIC_ACCEPTED=true`.
- **Aviso aos titulares** de ingressos emitidos antes da mudança (`services/qr-notice.ts`):
  - `npm run email:aviso-qr` simula (só conta);
  - `-- --enviar` põe na fila um e-mail por titular e evento futuro (não duplica, vence no início do evento), e o `email:worker` envia.

## O que falta (por prioridade)

1. ~~**Vazamento entre organizações em WRONG_EVENT.**~~ **Feito.** Ao ler um
   ingresso de outra organização, a portaria recebia o código, o titular e o
   tipo do ingresso, e a leitura ficava vinculada ao ingresso alheio. Assim,
   `checkinHistory` da organização errada expunha o nome do comprador.
2. ~~**Token do QR em claro no banco.**~~ — feito: token = HMAC(`QR_TOKEN_SECRET`,
   código, versão), banco só com `validationTokenHash` e `tokenVersion` (migração
   `20261114180000_qr_token_hash`). Resta: ingressos emitidos antes (versão 0) ainda
   não usados guardam o token antigo em `legacyValidationToken` até o check-in ou a
   transferência. Testes em `zz-qr-token-hash.test.ts`.
3. ~~**Permissão verificada fora da transação.**~~ — feito: `checkInTicket` trava a
   organização (FOR SHARE, antes do evento) e chama `resolveCheckinAccess` dentro da
   transação. Atribuição/retirada da portaria (`assignStaffToEvent`, agora em
   transação), troca de papel e remoção de membro travam a mesma linha em modo
   exclusivo, então a retirada espera as leituras em curso e as seguintes recusam.
   Teste em `zz-integrity-checkin-admin.test.ts`.
4. ~~**Janela de abertura do check-in.**~~ — feito: `Event.checkinOpensMinutesBefore`
   (padrão 6 h; o organizador escolhe de 0 a 7 dias na página do leitor, auditado como
   `event.checkin_opening`). Antes da abertura a leitura volta `EVENT_NOT_ACTIVE` com
   `opensAt` ("Check-in ainda não abriu: abre …") sem gastar o ingresso. A lista
   offline pode ser baixada nas 12 h anteriores e leva `opensAt`; o aparelho também
   recusa antes da abertura. O banco aceita até 1 ano (fixtures de teste e seed de
   demonstração deixam a portaria aberta).
5. ~~**Ingressos de pagamento simulado**~~ — feito: `ticket.simulated` na resposta e
   `sim` na lista offline; o leitor mostra "Teste · pagamento simulado, sem valor".
6. ~~**Histórico**~~ — feito: `/check-in/[eventId]/historico` (quem vê todas as
   leituras): totais por resultado, entradas por hora no fuso do evento, filtros por
   resultado e origem, paginação e CSV (`/check-in/[eventId]/historico/csv`,
   auditado como `checkin.history_exported`).
7. ~~**Limite de leituras em memória por processo**~~ — já resolvido: `rate-limit.ts`
   guarda as janelas no Postgres (`RateLimitBucket`), valendo entre instâncias.
8. **Leitor:** ~~sem som~~ (feito: bipe agudo para entrada liberada, grave repetido
   para recusa; botão liga/desliga guardado no aparelho) e ~~sem lanterna~~ (já
   existia). Faltam: overlay fixo por 2,2 s, contadores só atualizam após uma
   leitura, aviso de câmera lenta.
9. **Testes:** ~~janela de 12 h, listagem `/check-in` por papel, PDF sem REVOKED~~ —
   feitos em `zz-checkin-window-history.test.ts` (a listagem virou
   `listCheckinEvents` e passou a esconder eventos atribuídos a quem não é mais
   portaria). Falta um e2e de ingresso reembolsado → REVOKED no leitor.

## Dependências de outros agentes

| Agente | O que precisamos |
| --- | --- |
| `banco-de-dados` | Lacuna 2: `IssuedTicket.validationTokenHash` (único) e `tokenVersion`, migração que preencha o hash dos ingressos existentes e depois remova `validationToken`. Lacuna 4 (opcional): `Event.checkinOpensMinutesBefore`. |
| `pagamentos-financeiro` | Contrato (a) `ticketsHeldByAccount` (o aceite já o usa quando existir). Até D7, decidir se bloqueia o reembolso ao comprador de ingresso transferido. Dono de `tickets.ts` (formato e emissão do QR) e de `loadPdfTickets`. A lacuna 2 muda a emissão. A revogação no reembolso precisa continuar sob a trava Event → Order → ingressos, pois o check-in depende dessa ordem. |
| `area-organizador` | Atribui e remove a equipe do evento (`assignStaffToEvent`). A lacuna 3 depende de a remoção não precisar de outra trava. O CSV do histórico (lacuna 6) pode ser exibido no painel do evento. |
| `paginas-publicas` | `/meus-ingressos` e o layout compartilhado; `/ingressos/[code]` é desta área. |
| `admin` | Revogação administrativa (`revocationReason = ADMIN`) aparece como REVOKED no leitor. |
