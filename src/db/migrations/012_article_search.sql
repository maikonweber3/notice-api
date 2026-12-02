-- Busca de artigos em título + resumo, com tolerância a acentos e erros de
-- digitação (unaccent + FTS português + pg_trgm).
-- Rollback: ver FEATURES_LOG (drop das colunas/índices/função; unaccent pode
-- ser removido; pg_trgm já existia e deve permanecer).

CREATE EXTENSION IF NOT EXISTS unaccent;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- unaccent() é STABLE; o wrapper imutável é necessário para generated columns
-- e índices. A forma de 2 argumentos fixa o dicionário.
CREATE OR REPLACE FUNCTION public.immutable_unaccent(text)
RETURNS text
LANGUAGE sql
IMMUTABLE PARALLEL SAFE STRICT
AS $func$
  SELECT public.unaccent('public.unaccent', $1)
$func$;

ALTER TABLE articles
  ADD COLUMN IF NOT EXISTS search_text text
  GENERATED ALWAYS AS (
    public.immutable_unaccent(lower(
      coalesce(title, '') || ' ' || coalesce(summary, '')
    ))
  ) STORED;

ALTER TABLE articles
  ADD COLUMN IF NOT EXISTS search_tsv tsvector
  GENERATED ALWAYS AS (
    setweight(
      to_tsvector('portuguese', public.immutable_unaccent(coalesce(title, ''))),
      'A'
    ) || setweight(
      to_tsvector('portuguese', public.immutable_unaccent(coalesce(summary, ''))),
      'B'
    )
  ) STORED;

CREATE INDEX IF NOT EXISTS idx_articles_search_text_trgm
  ON articles USING gin (search_text gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_articles_search_tsv
  ON articles USING gin (search_tsv);
