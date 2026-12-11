# Meta Pixel da TICKET24

Mede as campanhas da própria plataforma (Instagram e Facebook) para captar organizadores. É separado dos pixels que cada organizador configura no evento dele (`src/features/tracking/ad-tracking.tsx`).

## O que é medido

| Evento | Onde | Como |
|---|---|---|
| `PageView` | Página inicial e `/publique-seu-evento` | Pixel no navegador |
| `Lead` | Formulário "Quer vender ingressos aqui?" enviado | Pixel no navegador |
| `CompleteRegistration` | Organização criada em `/organizador/cadastro` ou `/organizador/organizacoes/nova` | Conversions API, pelo servidor |

O cadastro sai do servidor porque `/organizador/*` usa a CSP restrita, sem scripts de terceiros (`RESTRICTED_CSP_SOURCES` em `next.config.ts`). O reenvio de cadastro recusado não conta de novo. O `event_id` é `org-<id da organização>`.

## Privacidade (LGPD)

- Nada carrega sem o aceite no aviso de cookies dessas páginas. A escolha fica no cookie `eb_consent`, na chave `ticket24`, e é separada das escolhas por organizador.
- Sem o aceite, o servidor também não envia o cadastro.
- O Pixel é carregado sem configuração automática (`autoConfig` desligado). A URL vista por ele mantém só os `utm_*` e o `fbclid`.
- Os eventos vão só para o Pixel da TICKET24 (`trackSingle`). O mesmo vale para os pixels dos organizadores: um nunca recebe eventos do outro.
- A Conversions API recebe apenas os cookies `_fbp` e `_fbc`, o IP e o navegador. Não recebe nome, e-mail, telefone, CPF ou CNPJ.
- A política de privacidade (`src/content/legal/privacy.ts`) descreve tudo isso.

## Como ligar

1. No Gerenciador de Eventos da Meta, crie um conjunto de dados (Pixel) para o site e copie o ID.
2. Em Configurações > Conversions API, gere um token de acesso.
3. Na Vercel (Production), configure `META_PIXEL_ID` e `META_CAPI_ACCESS_TOKEN`.
4. Faça um novo deploy. A home e a Publique seu evento são pré-renderizadas, então o ID só entra no build seguinte.
5. Verifique o domínio `ticket24.com.br` no Gerenciador de Negócios.
6. Teste pela aba "Testar eventos": abra o site, aceite o aviso e confira o `PageView`.
7. Na campanha, escolha o objetivo Cadastros, com o evento de conversão `CompleteRegistration`. Ou use Leads, com o evento `Lead`.

Sem as variáveis, nada aparece: nem o aviso, nem o Pixel.
