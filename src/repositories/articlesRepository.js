import { pool } from "../db/pool.js";
import { sanitizePlainText, toPlainTextOrNull } from "../utils/plainText.js";
import { normalizeImageUrl } from "../utils/articleImage.js";
import { extractKeywords } from "../utils/relatedKeywords.js";
import { annotateAnimeFlags, isSpoilerText, ONE_PIECE_REGEX, SPOILER_REGEX } from "../utils/animeTopics.js";
import { computeTrending } from "../utils/trending.js";
import { applyArticleSearch, shouldSearchAllCategories } from "../utils/articleSearch.js";

function sanitizeArticle(row) {
  if (!row) return row;
  const title = sanitizePlainText(row.title) || row.title;
  return annotateAnimeFlags({
    ...row,
    title,
    summary: toPlainTextOrNull(row.summary, { maxLength: 500 }),
    imageUrl: normalizeImageUrl(row.imageUrl) || null,
    body: null,
    bodyGeneratedAt: null,
  });
}

export async function insertArticles(articles) {
  if (articles.length === 0) {
    return { inserted: 0 };
  }

  const client = await pool.connect();
  let inserted = 0;
  try {
    await client.query("BEGIN");
    for (const article of articles) {
      const result = await client.query(
        `
        INSERT INTO articles (
          source_id, source_type, source_name, source_url, category, title, url, summary,
          image_url, published_at, collected_at, content_hash
        )
        SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12
        WHERE NOT EXISTS (
          SELECT 1 FROM articles existing
          WHERE $7::text IS NOT NULL
            AND existing.url = $7
            AND existing.category = $5
        )
        ON CONFLICT (content_hash) DO NOTHING
      `,
        [
          article.sourceId || null,
          article.sourceType,
          article.sourceName || null,
          article.sourceUrl,
          article.category,
          article.title,
          article.url || null,
          article.summary || null,
          article.imageUrl || null,
          article.publishedAt || null,
          article.collectedAt || new Date().toISOString(),
          article.contentHash,
        ]
      );
      inserted += result.rowCount;
    }
    await client.query("COMMIT");
    return { inserted };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function findArticles(filters) {
  const params = [];
  const clauses = [];

  if (filters.category && !shouldSearchAllCategories(filters)) {
    params.push(filters.category);
    clauses.push(`category = $${params.length}`);
  }
  if (filters.sourceName) {
    params.push(filters.sourceName);
    clauses.push(`source_name = $${params.length}`);
  }
  if (filters.sourceType) {
    params.push(filters.sourceType);
    clauses.push(`source_type = $${params.length}`);
  }
  if (filters.from) {
    params.push(filters.from);
    clauses.push(`COALESCE(published_at, collected_at) >= $${params.length}::timestamptz`);
  }
  if (filters.to) {
    params.push(filters.to);
    clauses.push(`COALESCE(published_at, collected_at) <= $${params.length}::timestamptz`);
  }
  const search = applyArticleSearch(filters, params, clauses);
  if (filters.onePiece) {
    params.push(ONE_PIECE_REGEX);
    clauses.push(
      `(source_name ILIKE '%one piece%' OR source_name ILIKE '%one-piece%' OR title ~* $${params.length} OR COALESCE(summary, '') ~* $${params.length})`,
    );
  }
  if (filters.spoiler) {
    params.push(SPOILER_REGEX);
    clauses.push(`(title ~* $${params.length} OR COALESCE(summary, '') ~* $${params.length})`);
  }

  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const whereParamCount = params.length;
  const rankSql = search.active ? search.bindRank(params) : null;
  params.push(filters.limit);
  const limitParam = `$${params.length}`;
  params.push(filters.offset);
  const offsetParam = `$${params.length}`;

  const query = `
    SELECT
      id,
      source_type AS "sourceType",
      source_name AS "sourceName",
      source_url AS "sourceUrl",
      category,
      title,
      url,
      summary,
      body,
      body_generated_at AS "bodyGeneratedAt",
      published_at AS "publishedAt",
      image_url AS "imageUrl",
      collected_at AS "collectedAt"
    FROM articles
    ${where}
    ORDER BY ${rankSql ? `${rankSql} DESC, ` : ""}COALESCE(published_at, collected_at) DESC
    LIMIT ${limitParam} OFFSET ${offsetParam}
  `;

  const [rowsResult, countResult] = await Promise.all([
    pool.query(query, params),
    pool.query(`SELECT COUNT(*)::int AS total FROM articles ${where}`, params.slice(0, whereParamCount)),
  ]);

  return {
    items: rowsResult.rows.map(sanitizeArticle),
    total: countResult.rows[0]?.total || 0,
  };
}

export async function getArticleById(id) {
  const result = await pool.query(
    `
    SELECT
      id,
      source_type AS "sourceType",
      source_name AS "sourceName",
      source_url AS "sourceUrl",
      category,
      title,
      url,
      summary,
      body,
      body_generated_at AS "bodyGeneratedAt",
      published_at AS "publishedAt",
      image_url AS "imageUrl",
      collected_at AS "collectedAt"
    FROM articles
    WHERE id = $1
  `,
    [id]
  );
  return sanitizeArticle(result.rows[0] || null);
}

export async function pruneArticles({ maxPerCategory = 0, maxAgeDays = 0 } = {}) {
  let deletedByAge = 0;
  let deletedByCount = 0;

  if (maxAgeDays > 0) {
    const ageResult = await pool.query(
      `
      DELETE FROM articles
      WHERE COALESCE(published_at, collected_at) < NOW() - ($1::text || ' days')::interval
    `,
      [maxAgeDays]
    );
    deletedByAge = ageResult.rowCount;
  }

  if (maxPerCategory > 0) {
    const countResult = await pool.query(
      `
      DELETE FROM articles a
      USING (
        SELECT id
        FROM (
          SELECT
            id,
            ROW_NUMBER() OVER (
              PARTITION BY category
              ORDER BY COALESCE(published_at, collected_at) DESC, id DESC
            ) AS rn
          FROM articles
        ) ranked
        WHERE rn > $1
      ) excess
      WHERE a.id = excess.id
    `,
      [maxPerCategory]
    );
    deletedByCount = countResult.rowCount;
  }

  return {
    deleted: deletedByAge + deletedByCount,
    deletedByAge,
    deletedByCount,
  };
}

export async function findRecentArticlesForTheme({
  category,
  groupId,
  limit = 12,
  maxAgeHours = 36,
} = {}) {
  const result = await pool.query(
    `
    SELECT
      a.id,
      a.source_type AS "sourceType",
      a.source_name AS "sourceName",
      a.source_url AS "sourceUrl",
      a.category,
      a.title,
      a.url,
      a.summary,
      a.body,
      a.body_generated_at AS "bodyGeneratedAt",
      a.published_at AS "publishedAt",
      a.image_url AS "imageUrl",
      a.collected_at AS "collectedAt"
    FROM articles a
    WHERE a.category = $1
      AND COALESCE(a.published_at, a.collected_at)
        >= NOW() - ($3::text || ' hours')::interval
      AND NOT EXISTS (
        SELECT 1
        FROM whatsapp_post_queue q
        WHERE q.article_id = a.id
          AND q.group_id = $2
          AND q.status IN ('pending', 'processing', 'posted')
      )
    ORDER BY
      (a.body IS NOT NULL) DESC,
      COALESCE(a.published_at, a.collected_at) DESC,
      a.id DESC
    LIMIT $4
  `,
    [category, groupId, maxAgeHours, limit]
  );
  return result.rows.map(sanitizeArticle);
}

export async function findEnrichedArticlesNotQueued({ groupId, limit = 3 } = {}) {
  const result = await pool.query(
    `
    SELECT
      a.id,
      a.source_type AS "sourceType",
      a.source_name AS "sourceName",
      a.source_url AS "sourceUrl",
      a.category,
      a.title,
      a.url,
      a.summary,
      a.body,
      a.body_generated_at AS "bodyGeneratedAt",
      a.published_at AS "publishedAt",
      a.image_url AS "imageUrl",
      a.collected_at AS "collectedAt"
    FROM articles a
    WHERE a.body IS NOT NULL
      AND a.body_generated_at IS NOT NULL
      AND NOT EXISTS (
        SELECT 1
        FROM whatsapp_post_queue q
        WHERE q.article_id = a.id
          AND q.group_id = $1
          AND q.status IN ('pending', 'processing', 'posted')
      )
    ORDER BY a.body_generated_at DESC, a.id DESC
    LIMIT $2
  `,
    [groupId, limit]
  );
  return result.rows.map(sanitizeArticle);
}

export async function findRandomArticle({ maxAgeDays = 7 } = {}) {
  const result = await pool.query(
    `
    SELECT
      id,
      source_type AS "sourceType",
      source_name AS "sourceName",
      source_url AS "sourceUrl",
      category,
      title,
      url,
      summary,
      body,
      published_at AS "publishedAt",
      image_url AS "imageUrl",
      collected_at AS "collectedAt"
    FROM articles
    WHERE COALESCE(published_at, collected_at) >= NOW() - ($1::text || ' days')::interval
    ORDER BY RANDOM()
    LIMIT 1
  `,
    [maxAgeDays]
  );
  return sanitizeArticle(result.rows[0] || null);
}

export async function countArticles() {
  const result = await pool.query(`SELECT COUNT(*)::int AS total FROM articles`);
  return result.rows[0]?.total || 0;
}

export async function findArticlesPendingEnrichment({ category, limit = 10 } = {}) {
  const params = [];
  const clauses = ["body IS NULL"];

  if (category) {
    params.push(category);
    clauses.push(`category = $${params.length}`);
  }

  params.push(limit);
  const limitParam = `$${params.length}`;

  const result = await pool.query(
    `
    SELECT
      id,
      source_type AS "sourceType",
      source_name AS "sourceName",
      source_url AS "sourceUrl",
      category,
      title,
      url,
      summary,
      published_at AS "publishedAt",
      image_url AS "imageUrl",
      collected_at AS "collectedAt"
    FROM articles
    WHERE ${clauses.join(" AND ")}
    ORDER BY COALESCE(published_at, collected_at) DESC, id DESC
    LIMIT ${limitParam}
  `,
    params
  );

  return result.rows.map(sanitizeArticle);
}

export async function updateArticleBody(id, body) {
  const result = await pool.query(
    `
    UPDATE articles
    SET body = $2, body_generated_at = NOW()
    WHERE id = $1
  `,
    [id, body]
  );
  return { updated: result.rowCount };
}

export async function getStats() {
  const [byCategory, bySource, totalResult] = await Promise.all([
    pool.query(`
      SELECT category, COUNT(*)::int AS count
      FROM articles
      GROUP BY category
      ORDER BY count DESC
    `),
    pool.query(`
      SELECT source_name AS "sourceName", COUNT(*)::int AS count
      FROM articles
      GROUP BY source_name
      ORDER BY count DESC
      LIMIT 20
    `),
    pool.query(`SELECT COUNT(*)::int AS total FROM articles`),
  ]);

  return {
    total: totalResult.rows[0]?.total || 0,
    byCategory: byCategory.rows,
    bySource: bySource.rows,
  };
}

/**
 * Notícias relacionadas: ranking por palavras do título ponderadas por raridade
 * (IDF) sobre um índice em memória das notícias dos últimos 30 dias
 * (~3k títulos, recarregado a cada 5 min; sem migration). Prioriza a mesma
 * categoria e completa com as mais novas da categoria quando há poucos matches.
 */
const RELATED_INDEX_TTL_MS = 5 * 60 * 1000;
let relatedIndex = null;
let relatedIndexLoading = null;

async function loadRelatedIndex(maxAgeDays = 30) {
  const result = await pool.query(
    `
    SELECT id, category, title, COALESCE(published_at, collected_at) AS ts
    FROM articles
    WHERE COALESCE(published_at, collected_at) >= NOW() - ($1::text || ' days')::interval
  `,
    [maxAgeDays],
  );
  const docs = [];
  const df = new Map();
  for (const row of result.rows) {
    const title = sanitizePlainText(row.title) || row.title || "";
    const words = new Set(extractKeywords(title, 40));
    for (const w of words) df.set(w, (df.get(w) || 0) + 1);
    docs.push({
      id: Number(row.id),
      category: row.category,
      titleKey: title.toLowerCase(),
      ts: new Date(row.ts).getTime(),
      words,
    });
  }
  return { at: Date.now(), docs, df, n: docs.length };
}

async function getRelatedIndex() {
  if (relatedIndex && Date.now() - relatedIndex.at < RELATED_INDEX_TTL_MS) {
    return relatedIndex;
  }
  if (!relatedIndexLoading) {
    relatedIndexLoading = loadRelatedIndex()
      .then((idx) => {
        relatedIndex = idx;
        return idx;
      })
      .finally(() => {
        relatedIndexLoading = null;
      });
  }
  // Serve o índice antigo enquanto recarrega, se houver
  return relatedIndex || relatedIndexLoading;
}

const RELATED_SELECT = `
      id,
      source_type AS "sourceType",
      source_name AS "sourceName",
      source_url AS "sourceUrl",
      category,
      title,
      url,
      summary,
      body,
      body_generated_at AS "bodyGeneratedAt",
      published_at AS "publishedAt",
      image_url AS "imageUrl",
      collected_at AS "collectedAt"`;

export async function findRelatedArticles(id, { limit = 6 } = {}) {
  const base = await pool.query(
    `SELECT id, category, title FROM articles WHERE id = $1`,
    [id],
  );
  const article = base.rows[0];
  if (!article) return null;
  const articleId = Number(article.id);

  const title = sanitizePlainText(article.title) || article.title || "";
  const keywords = extractKeywords(title, 20);
  const index = await getRelatedIndex();
  const idf = (w) => Math.log(1 + index.n / (index.df.get(w) || 1));
  const minScore = Math.log(1 + index.n / 8);

  const seenTitles = new Set([title.toLowerCase()]);
  const scored = [];
  if (keywords.length > 0) {
    for (const doc of index.docs) {
      if (doc.id === articleId) continue;
      let score = 0;
      let hits = 0;
      let rareHit = false;
      for (const w of keywords) {
        if (!doc.words.has(w)) continue;
        hits += 1;
        score += idf(w);
        if ((index.df.get(w) || 0) <= 8 && w.length >= 6) rareHit = true;
      }
      // 2+ palavras com peso suficiente, ou 1 palavra rara (nome próprio etc.)
      if ((hits >= 2 && score >= minScore) || (hits === 1 && rareHit)) {
        if (doc.category === article.category) score *= 1.15;
        scored.push({ doc, score });
      }
    }
    scored.sort((a, b) => b.score - a.score || b.doc.ts - a.doc.ts);
  }

  const pickedIds = [];
  for (const { doc } of scored) {
    if (seenTitles.has(doc.titleKey)) continue;
    seenTitles.add(doc.titleKey);
    pickedIds.push(doc.id);
    if (pickedIds.length >= limit) break;
  }

  let topicRows = [];
  if (pickedIds.length > 0) {
    const r = await pool.query(
      `SELECT ${RELATED_SELECT} FROM articles WHERE id = ANY($1::bigint[])`,
      [pickedIds],
    );
    const byId = new Map(r.rows.map((row) => [Number(row.id), row]));
    topicRows = pickedIds.map((pid) => byId.get(pid)).filter(Boolean);
  }
  const items = topicRows.map((row) => ({ ...sanitizeArticle(row), relatedBy: "topic" }));

  if (items.length < limit) {
    const exclude = [articleId, ...items.map((r) => Number(r.id))];
    const fill = await pool.query(
      `
      SELECT ${RELATED_SELECT}
      FROM articles
      WHERE category = $1 AND NOT (id = ANY($2::bigint[]))
      ORDER BY COALESCE(published_at, collected_at) DESC
      LIMIT $3
    `,
      [article.category, exclude, (limit - items.length) * 2],
    );
    for (const row of fill.rows) {
      const clean = sanitizeArticle(row);
      const key = (clean.title || "").toLowerCase();
      if (seenTitles.has(key)) continue;
      seenTitles.add(key);
      items.push({ ...clean, relatedBy: "category" });
      if (items.length >= limit) break;
    }
  }

  return { articleId, keywords, items };
}

export async function fillMissingArticleImages(pairs) {
  if (!pairs || pairs.length === 0) return 0;
  const client = await pool.connect();
  let updated = 0;
  try {
    for (const pair of pairs) {
      if (!pair?.url || !pair?.imageUrl) continue;
      const result = await client.query(
        `
        UPDATE articles
        SET image_url = $1
        WHERE url = $2
          AND category = $3
          AND (image_url IS NULL OR image_url = '')
        `,
        [pair.imageUrl, pair.url, pair.category],
      );
      updated += result.rowCount;
    }
    return updated;
  } finally {
    client.release();
  }
}

export async function listArticlesMissingImage({ limit = 500, offset = 0 } = {}) {
  const result = await pool.query(
    `
    SELECT id, url, source_url AS "sourceUrl", category, image_url AS "imageUrl"
    FROM articles
    WHERE (image_url IS NULL OR image_url = '')
      AND url IS NOT NULL
      AND url <> ''
    ORDER BY COALESCE(published_at, collected_at) DESC, id DESC
    LIMIT $1 OFFSET $2
    `,
    [limit, offset],
  );
  return result.rows;
}

export async function setArticleImage(id, imageUrl) {
  const result = await pool.query(
    `
    UPDATE articles
    SET image_url = $2
    WHERE id = $1
      AND (image_url IS NULL OR image_url = '')
    `,
    [id, imageUrl],
  );
  return result.rowCount;
}

export async function countArticleImages() {
  const result = await pool.query(
    `
    SELECT
      count(*)::int AS total,
      count(*) FILTER (WHERE image_url IS NOT NULL AND image_url <> '')::int AS with_image
    FROM articles
    `,
  );
  return result.rows[0];
}

/**
 * Notícias em alta: histórias cobertas por várias fontes nas últimas horas e
 * termos que subiram. Calculado em memória sobre os títulos dos últimos 7 dias
 * (<= ~3k linhas) e cacheado por 5 min — sem migration e sem depender de IDs
 * estáveis (os IDs mudam com a ingestão/limpeza; o cache é curto de propósito).
 */
const TRENDING_TTL_MS = 5 * 60 * 1000;
const trendingCache = new Map();
const trendingLoading = new Map();

async function loadTrending(windowHours, maxStories) {
  const result = await pool.query(
    `
    SELECT id, source_name, category, title, image_url,
           COALESCE(published_at, collected_at) AS ts
    FROM articles
    WHERE COALESCE(published_at, collected_at) >= NOW() - interval '7 days'
  `,
  );
  const docs = [];
  for (const row of result.rows) {
    const title = sanitizePlainText(row.title) || row.title || "";
    if (!title || isSpoilerText(title)) continue;
    docs.push({
      id: Number(row.id),
      source: row.source_name,
      category: row.category,
      title,
      ts: new Date(row.ts).getTime(),
      hasImage: Boolean(normalizeImageUrl(row.image_url)),
    });
  }
  const trending = computeTrending(docs, { windowHours, maxStories });

  const ids = new Set();
  for (const s of trending.stories) {
    ids.add(s.leadId);
    for (const i of s.itemIds) ids.add(i);
  }
  let byId = new Map();
  if (ids.size > 0) {
    const r = await pool.query(
      `SELECT ${RELATED_SELECT} FROM articles WHERE id = ANY($1::bigint[])`,
      [[...ids]],
    );
    byId = new Map(r.rows.map((row) => [Number(row.id), sanitizeArticle(row)]));
  }
  const stories = [];
  for (const s of trending.stories) {
    const lead = byId.get(s.leadId);
    if (!lead) continue; // removida pela limpeza entre as duas consultas
    stories.push({
      rank: stories.length + 1,
      sourceCount: s.sourceCount,
      articleCount: s.articleCount,
      category: lead.category || s.category,
      keywords: s.keywords,
      newestAt: new Date(s.newestAt).toISOString(),
      lead,
      items: s.itemIds.map((i) => byId.get(i)).filter(Boolean),
    });
  }
  return {
    generatedAt: new Date().toISOString(),
    windowHours: trending.windowHours,
    analyzed: trending.analyzed,
    stories,
    topics: trending.topics,
  };
}

export async function getTrending({ hours = 24, limit = 12 } = {}) {
  const windowHours = Math.min(Math.max(Math.round(hours) || 24, 3), 72);
  const maxStories = Math.min(Math.max(Math.round(limit) || 12, 1), 30);
  const key = `${windowHours}:${maxStories}`;
  const cached = trendingCache.get(key);
  if (cached && Date.now() - cached.at < TRENDING_TTL_MS) return cached.data;
  let loading = trendingLoading.get(key);
  if (!loading) {
    loading = loadTrending(windowHours, maxStories)
      .then((data) => {
        trendingCache.set(key, { at: Date.now(), data });
        return data;
      })
      .finally(() => trendingLoading.delete(key));
    trendingLoading.set(key, loading);
  }
  try {
    return await loading;
  } catch (err) {
    if (cached) return cached.data; // serve o cache antigo se o banco falhar
    throw err;
  }
}
