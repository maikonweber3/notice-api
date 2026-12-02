const MAX_QUERY_LENGTH = 200;
const MAX_TOKENS = 8;
const MIN_TOKEN_LENGTH = 2;
const MAX_TOKEN_LENGTH = 40;

const STOPWORDS = new Set([
  "a",
  "o",
  "as",
  "os",
  "e",
  "ou",
  "de",
  "da",
  "do",
  "das",
  "dos",
  "em",
  "no",
  "na",
  "nos",
  "nas",
  "um",
  "uma",
  "uns",
  "umas",
  "ao",
  "aos",
  "para",
  "pra",
  "pro",
  "por",
  "com",
  "se",
  "que",
  "pelo",
  "pela",
  "pelos",
  "pelas",
  "the",
  "and",
  "of",
  "in",
  "on",
  "to",
  "for",
  "at",
  "from",
]);

export function normalizeSearchText(text) {
  return String(text || "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function escapeLikePattern(text) {
  return String(text).replace(/[\\%_]/g, "\\$&");
}

export function parseSearchQuery(q) {
  const raw = typeof q === "string" ? q.trim() : "";
  const normalized = normalizeSearchText(raw).slice(0, MAX_QUERY_LENGTH);
  if (!normalized) {
    return { raw: "", normalized: "", tokens: [] };
  }

  const tokens = [];
  const seen = new Set();
  for (const token of normalized.split(/[^a-z0-9]+/)) {
    if (!token || token.length < MIN_TOKEN_LENGTH || token.length > MAX_TOKEN_LENGTH) {
      continue;
    }
    if (STOPWORDS.has(token) || seen.has(token)) continue;
    seen.add(token);
    tokens.push(token);
    if (tokens.length >= MAX_TOKENS) break;
  }

  return { raw, normalized, tokens };
}

/**
 * Adds a parameterized search predicate and a ranking SQL expression.
 * The articles table is referenced without an alias.
 */
export function applyArticleSearch(filters, params, clauses) {
  const parsed = parseSearchQuery(filters.q);
  if (!parsed.normalized) {
    return { active: false, rankSql: null, tokens: [] };
  }

  const tokens = parsed.tokens.length > 0 ? parsed.tokens : [parsed.normalized];
  params.push(tokens);
  const tokensParam = `$${params.length}::text[]`;

  clauses.push(`(
    SELECT bool_and(
      articles.search_text LIKE '%' || replace(replace(replace(token, chr(92), chr(92) || chr(92)), '%', chr(92) || '%'), '_', chr(92) || '_') || '%' ESCAPE chr(92)
      OR articles.search_tsv @@ plainto_tsquery('portuguese', token)
      OR (
        char_length(token) >= 4
        AND word_similarity(token, articles.search_text) >= 0.5
        AND EXISTS (
          SELECT 1
          FROM regexp_split_to_table(articles.search_text, '[^[:alnum:]]+') AS w
          WHERE char_length(w) >= 4
            AND left(w, 1) = left(token, 1)
            AND abs(char_length(w) - char_length(token)) <= 2
            AND word_similarity(token, w) >= 0.6
        )
      )
    )
    FROM unnest(${tokensParam}) AS token
  )`);

  let boostSql = "0";
  if (filters.boostCategory) {
    params.push(filters.boostCategory);
    boostSql = `CASE WHEN articles.category = $${params.length} THEN 0.4 ELSE 0 END`;
  }

  const titleNorm = `public.immutable_unaccent(lower(articles.title))`;
  const rankSql = `(
    (
      SELECT count(*)::float
      FROM unnest(${tokensParam}) AS t
      WHERE ${titleNorm} LIKE '%' || replace(replace(replace(t, chr(92), chr(92) || chr(92)), '%', chr(92) || '%'), '_', chr(92) || '_') || '%' ESCAPE chr(92)
         OR (char_length(t) >= 4 AND word_similarity(t, ${titleNorm}) >= 0.6)
    ) / GREATEST(cardinality(${tokensParam}), 1) * 4
    + COALESCE(ts_rank_cd(articles.search_tsv, plainto_tsquery('portuguese', array_to_string(${tokensParam}, ' '))), 0) * 8
    + COALESCE((SELECT avg(word_similarity(t, articles.search_text)) FROM unnest(${tokensParam}) AS t), 0) * 2
    + EXP(-GREATEST(EXTRACT(EPOCH FROM (NOW() - COALESCE(articles.published_at, articles.collected_at))), 0) / 86400.0 / 14.0) * 1.5
    + ${boostSql}
  )`;

  return { active: true, rankSql, tokens };
}

export function shouldSearchAllCategories(filters) {
  return String(filters.searchScope || "").toLowerCase() === "all";
}
