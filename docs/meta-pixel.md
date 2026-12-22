# Meta Pixel da TICKET24

Mede as campanhas da própria plataforma (Instagram e Facebook) para captar organizadores. É separado dos pixels que cada organizador configura no evento dele (`src/features/tracking/ad-tracking.tsx`).

## O que é medido

| Evento | Onde | Como |
|---|---|---|
| `PageView` | Página inicial e `/publique-seu-evento` | Pixel no navegador |
| `Lead` | Clique em "Chamar no WhatsApp" na seção "Quer vender ingressos aqui?" | Pixel no navegador |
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

## Testar o cadastro em "Testar eventos"

A aba "Testar eventos" só mostra eventos do servidor que levam o código de teste. Sem ele, o `CompleteRegistration` aparece apenas em Visão geral, com atraso de 20 a 30 minutos.

1. Em "Testar eventos", copie o código da seção da Conversions API (algo como `TEST12345`).
2. Na Vercel (Production), crie `META_CAPI_TEST_EVENT_CODE` com esse código e faça Redeploy.
3. No mesmo navegador, aceite o aviso em `/publique-seu-evento` e cadastre uma organização de teste. Depois, recuse-a no `/admin`.
4. O `CompleteRegistration` aparece na aba em poucos segundos.
5. **Apague a variável e faça Redeploy.** Com o código ligado, o Meta trata os cadastros como teste, e eles não contam para as campanhas.
