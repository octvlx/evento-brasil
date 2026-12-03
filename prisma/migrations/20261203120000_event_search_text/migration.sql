-- Busca textual sem recalcular a descrição a cada consulta (A3 da auditoria de desempenho,
-- 12/2026). O ranking (src/server/services/search-ranking.ts) normalizava resumo e descrição
-- de TODO evento público em cada busca e em cada sugestão. Agora o texto já normalizado fica
-- em "Event"."searchText", mantido por trigger: vale para qualquer caminho de escrita
-- (assistente, edição, admin, seed) sem depender do código. Nenhum dado existente muda;
-- a coluna nova é preenchida aqui mesmo para os eventos que já existem.

-- Mesma normalização de `norm` em search-ranking.ts (e de normalizeSearchText no TS):
-- minúsculas, sem acento, tudo o que não é letra/número vira espaço, espaço nas pontas.
-- Os dois textos do translate precisam ser idênticos aos de ACCENTED/PLAIN no código.
CREATE FUNCTION "eb_search_norm"(input TEXT) RETURNS TEXT
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  AS $$ SELECT ' ' || regexp_replace(translate(lower(coalesce(input, '')), 'áàâãäåéèêëíìîïóòôõöúùûüçñýÿ', 'aaaaaaeeeeiiiiooooouuuucnyy'), '[^a-z0-9]+', ' ', 'g') || ' ' $$;

-- AddColumn (resumo + descrição normalizados; fora do Prisma Client, @ignore no schema)
ALTER TABLE "Event" ADD COLUMN "searchText" TEXT;

-- Recalculado em toda inserção e atualização: escrever a coluna à mão não tem efeito.
CREATE FUNCTION "Event_search_text"() RETURNS TRIGGER
  LANGUAGE plpgsql
  AS $$
BEGIN
  NEW."searchText" := "eb_search_norm"(coalesce(NEW."summary", '') || ' ' || NEW."description");
  RETURN NEW;
END
$$;

CREATE TRIGGER "Event_search_text"
  BEFORE INSERT OR UPDATE ON "Event"
  FOR EACH ROW EXECUTE FUNCTION "Event_search_text"();

-- Preenche os eventos existentes (o trigger acima calcula a coluna).
UPDATE "Event" SET "searchText" = NULL;
