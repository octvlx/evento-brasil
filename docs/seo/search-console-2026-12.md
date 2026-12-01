# SEO — Search Console, dezembro de 2026

Prompt para analisar os dados do Google Search Console com uma IA e o resultado da
primeira execução (01/12/2026), feita com os dados exportados até 26/11/2026.

## 1. Prompt

```text
Você é um especialista sênior em SEO técnico e de conteúdo para marketplaces no Brasil.
Analise os dados do Google Search Console que vou anexar e me entregue um plano de ação
priorizado para aumentar os cliques orgânicos do meu site.

## Sobre o site
- TICKET24 (https://ticket24.com.br): marketplace brasileiro de descoberta e venda de
  ingressos para eventos (shows, festas, teatro, esportes, cursos etc.). Site novo: a
  primeira leitura do Google é de 22/11/2026.
- Público: compradores no Brasil, maioria no celular, buscando "ingressos + nome do
  evento/artista", "eventos em [cidade]", "o que fazer em [cidade] este fim de semana".
- Segundo público: produtores de eventos procurando onde vender ingressos
  ("plataforma para vender ingressos", "vender ingresso online taxa").
- Next.js na Vercel. Já existem: sitemap.xml, robots.txt, Open Graph e dados
  estruturados (Event nas páginas de evento; WebSite e Organization na home;
  BreadcrumbList e lista de eventos em cidade/categoria).
- www e http redirecionam (308) para https://ticket24.com.br.

## Tipos de página
- /                              home (canonical próprio)
- /eventos                       lista; com filtros na URL recebe noindex, follow
- /eventos/[slug]                evento com venda própria (canonical; noindex se "não listado")
- /eventos-externos/[slug]       evento de outra fonte com link de compra externa:
                                 "index, follow" enquanto futuro e com cidade/UF;
                                 noindex depois que passa ou sem cidade. O botão de
                                 compra externa é rel="nofollow".
- /eventos-externos/[slug]/ir    redirecionamento para o site externo (X-Robots-Tag noindex)
- /r/[código]                    link de divulgação: redireciona ao evento com UTMs
- /cidades e /cidades/[cidade]   canonical próprio
- /cidades/[cidade]/[categoria]  canonical; noindex, follow quando não há evento
- /organizadores/[slug]          perfil público do produtor (canonical)
- /publique-seu-evento           captação de produtores (canonical)
- /ajuda, /termos, /privacidade, /termos-organizador (canonical desde dez/2026)
- Áreas logadas (/minha-conta, /organizador, /admin, /checkout, /check-in, /entrar,
  /auth etc.): noindex e/ou bloqueadas no robots.txt, de propósito.

## Sitemap (conferido em 01/12/2026)
~77 URLs: 44 eventos externos, 25 páginas de cidade, 1 perfil de organizador, páginas
institucionais e nenhum evento de venda própria (ainda não há eventos próprios à venda).

## Evolução (Search Console, "Gráfico")
| Data       | Indexadas | Não indexadas | Impressões |
|------------|-----------|---------------|------------|
| 22/11/2026 | 0         | 6             | 0          |
| 23/11/2026 | 48        | 143           | 0          |
| 24/11/2026 | 48        | 143           | 7          |
| 25/11/2026 | 48        | 143           | 7          |
| 26/11/2026 | 48        | 143           | 60         |
Problemas não críticos: nenhum.

## Por que as páginas não foram indexadas
| Motivo                                             | Páginas | O que já sabemos |
|----------------------------------------------------|---------|------------------|
| Excluída pela tag "noindex"                        | 58 | Em geral proposital (eventos externos encerrados ou sem cidade, /eventos com filtros, cidade/categoria sem evento, páginas de conta e senha). |
| Cópia sem página canônica selecionada pelo usuário | 20 | /ajuda, /termos, /privacidade e /termos-organizador não tinham canonical (corrigido); a home ganhou canonical há poucos dias (PR #238). |
| Erro no servidor (5xx)                             | 1  | Provável período de manutenção do site. |
| Não encontrado (404)                               | 1  | Provável evento removido ou slug alterado. |
| Página com redirecionamento                        | 1  | Normal (www/http → https ou /r/[código]). |
| Detectada, mas não indexada no momento             | 53 | Site novo; maioria deve ser eventos externos. |
| Rastreada, mas não indexada no momento             | 9  | Suspeita: eventos externos ou cidades com 1 evento (pouco conteúdo). |

Correções já feitas pelo time técnico (não repetir): canonical nas 4 páginas
institucionais; noindex na tela de consentimento do login com Google; eventos externos
passaram de "index, nofollow" para "index, follow" e linkam a página da cidade.

## O que analisar
1. Indexação (prioridade): para cada motivo, com as URLs de exemplo anexadas, diga se é
   esperado ou problema e a ação (código, validação no Search Console ou ignorar);
   estratégia para "Detectada/Rastreada, mas não indexada"; o que fazer com eventos
   encerrados; quando clicar em "Validar correção".
2. Desempenho: consultas com muitas impressões e CTR baixo (títulos até ~60 caracteres e
   descrições até ~155, prontos); consultas na posição 8–20; marca × sem marca;
   comprador × produtor; celular × computador.
3. Dados estruturados: erros e avisos de Event; oportunidades (BreadcrumbList,
   Organization, FAQPage em /publique-seu-evento e /ajuda).
4. Core Web Vitals: grupos de URL que falham (LCP, INP, CLS) e causas prováveis.
5. Conteúdo e arquitetura: páginas de cidade e categoria que valem a pena; links
   internos evento ↔ cidade ↔ categoria ↔ organizador; /publique-seu-evento para
   buscas de produtores.

## Formato da resposta
- Resumo de 5 linhas: situação atual e as 3 maiores oportunidades.
- Tabela de ações: prioridade, problema, evidência (números), ação, páginas afetadas,
  impacto esperado, esforço.
- Títulos e descrições prontos, em português do Brasil.
- Separe código (time técnico), conteúdo e ações no Search Console.
- Não invente números: se faltar um dado, diga qual relatório exportar.
- Nada contra as diretrizes do Google (texto escondido, páginas em massa sem valor,
  compra de links).

Dados anexados: [CSVs do Search Console, incluindo as URLs de exemplo de cada motivo]
```

## 2. Resultado da execução (01/12/2026)

### Resumo
- O site tem cerca de uma semana no Google: 48 páginas indexadas de uma vez em 23/11 e
  impressões começando a subir (7 → 60/dia). O relatório está parado desde 23/11.
- Das 143 não indexadas, cerca de 79 são esperadas ou foram corrigidas: noindex
  proposital (58), sem canonical (20) e 1 redirecionamento.
- As outras 62 (detectadas/rastreadas e não indexadas) dependem de tempo, autoridade do
  domínio e conteúdo próprio das páginas de evento externo e de cidade.
- Maiores oportunidades: (1) eventos de venda própria no sitemap, com conteúdo único;
  (2) páginas de cidade com mais de um evento e texto útil; (3) links internos e
  menções externas para ganhar autoridade.

### Ações
| Prioridade | Problema | Evidência | Ação | Tipo | Esforço |
|---|---|---|---|---|---|
| Alta | Páginas institucionais sem canonical | 20 "Cópia sem canônica"; 4 páginas sem canonical no código | Canonical em /ajuda, /termos, /privacidade, /termos-organizador | Código (feito) | Pequeno |
| Alta | Eventos externos com "nofollow" na página inteira | 44 URLs no sitemap; o Google não seguia o link para /eventos e não havia link para a cidade | "index, follow" + trilha Eventos › Cidade › Evento externo; compra externa continua rel="nofollow" | Código (feito) | Pequeno |
| Média | Consentimento do login Google sem noindex | Página de autenticação sem meta robots | noindex | Código (feito) | Pequeno |
| Alta | Validar as correções | — | Após o deploy, "Validar correção" em "Cópia sem canônica"; inspecionar a URL do 5xx e do 404 e pedir nova verificação | Search Console | Pequeno |
| Alta | Nenhum evento de venda própria indexável | Sitemap sem /eventos/[slug] | Publicar eventos próprios com descrição, local, horário e imagem completos | Conteúdo | Médio |
| Média | Cidades com 1 evento podem ser "conteúdo escasso" | 25 páginas de cidade; 9 "Rastreada, mas não indexada" | Confirmar pelas URLs de exemplo; se forem cidades, avaliar noindex abaixo de N eventos ou texto próprio por cidade | Código/conteúdo | Médio |
| Média | Eventos externos sem texto próprio | Título, data e local vindos da fonte | Descrição curta própria (local, como chegar, categoria) nos eventos em destaque | Conteúdo | Médio |
| Baixa | Sitemap enviado? | Metadados: "Todas as páginas conhecidas" | Confirmar em Sitemaps que https://ticket24.com.br/sitemap.xml foi enviado e lido | Search Console | Pequeno |

### Títulos e descrições (produção, 01/12/2026)
Todos dentro dos limites (título ≤ 76 com o sufixo "| TICKET24", descrição ≤ 158).
Sem dados de consultas ainda (60 impressões), não há base para reescrever títulos;
refazer esta análise com o relatório de Desempenho depois de 4 semanas.

### Pendente
- Exportar as URLs de exemplo de cada motivo (clicar na linha → ⬇) para confirmar as
  suspeitas de 5xx, 404 e "Rastreada, mas não indexada".
- Repetir a análise com Desempenho → Consultas/Páginas quando houver volume.

## 3. Detalhe: "Excluída pela tag noindex" (58 URLs, exportadas em 01/12/2026)

Todas são noindex de propósito; nenhuma página que deveria aparecer no Google está aqui.

| Grupo | URLs | Por que é noindex | Ação |
|---|---|---|---|
| `/cidades/<cidade>/<categoria>` sem evento | ~31 | Categoria vazia na cidade (eventos externos não têm categoria) | A página da cidade passa a linkar só categorias com evento (PR desta análise) |
| `/cidades/<cidade>?categoria=<categoria>` | ~13 | Endereço antigo: redireciona (308) para `/cidades/<cidade>/<categoria>`, que está vazia | Some com o item acima, quando o Google rastrear de novo |
| `/eventos?cidade=…` e `/eventos?categoria=…` | 4 | Lista com filtros: noindex, follow | Nenhuma (esperado) |
| `/eventos-externos/<slug>/ir` | 10 | Saída para o site externo: X-Robots-Tag noindex; o link já é rel="nofollow" | Nenhuma (esperado) |
| `/eventos-externos/<slug>` encerrados | 2 | Evento de 26/11 já passou | Nenhuma (esperado) |

Não é preciso clicar em "Validar correção" neste motivo: ele deve encolher sozinho conforme o
Google deixa de encontrar links para as categorias vazias.
