import { pool } from "../db/pool.js";

export async function upsertSources(sources) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const source of sources) {
      await client.query(
        `
        INSERT INTO sources (name, category, source_type, source_url, selector, active)
        VALUES ($1, $2, $3, $4, $5, TRUE)
        ON CONFLICT (source_url, source_type, selector)
        DO UPDATE SET
          name = EXCLUDED.name,
          category = EXCLUDED.category,
          updated_at = NOW(),
          active = TRUE
      `,
        [
          source.name,
          source.category,
          source.sourceType,
          source.sourceUrl,
          source.selector || "",
        ]
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function listSources({ active = true, category } = {}) {
  const clauses = [];
  const params = [];
  if (active !== undefined) {
    params.push(active);
    clauses.push(`active = $${params.length}`);
  }
  if (category) {
    params.push(category);
    clauses.push(`category = $${params.length}`);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const query = `
    SELECT id, name, category, source_type AS "sourceType", source_url AS "sourceUrl", selector, active
    FROM sources
    ${where}
    ORDER BY category, name
  `;
  const result = await pool.query(query, params);
  return result.rows;
}

export async function deactivateSources(sources = []) {
  for (const source of sources) {
    await pool.query(
      `UPDATE sources SET active = FALSE, updated_at = NOW()
       WHERE source_url = $1 AND source_type = $2 AND active = TRUE`,
      [source.sourceUrl, source.sourceType]
    );
  }
}

/**
 * Grava o resultado da coleta de uma fonte (saúde das fontes).
 * Nunca lança: falha aqui não pode derrubar a ingestão.
 */
export async function recordSourceCheck(sourceId, { ok, itemCount = null, insertedCount = null, newestItemAt = null, durationMs = null, error = null }) {
  try {
    if (ok) {
      await pool.query(
        `UPDATE sources SET
           last_checked_at = NOW(), last_success_at = NOW(), consecutive_failures = 0,
           last_item_count = $2, last_inserted_count = $3, last_newest_item_at = $4, last_duration_ms = $5
         WHERE id = $1`,
        [sourceId, itemCount, insertedCount, newestItemAt, durationMs]
      );
    } else {
      await pool.query(
        `UPDATE sources SET
           last_checked_at = NOW(), last_error = $2, last_error_at = NOW(),
           consecutive_failures = consecutive_failures + 1, last_duration_ms = $3
         WHERE id = $1`,
        [sourceId, error, durationMs]
      );
    }
  } catch (err) {
    console.warn(`[sources] não foi possível gravar a saúde da fonte ${sourceId}: ${err.message}`);
  }
}

/** Fontes ativas com o resultado da última coleta e o volume de artigos no banco. */
export async function listSourceHealthRows() {
  const result = await pool.query(`
    SELECT s.id, s.name, s.category, s.source_type AS "sourceType", s.source_url AS "sourceUrl",
           s.last_checked_at AS "lastCheckedAt", s.last_success_at AS "lastSuccessAt",
           s.last_error AS "lastError", s.last_error_at AS "lastErrorAt",
           s.consecutive_failures AS "consecutiveFailures", s.last_item_count AS "lastItemCount",
           s.last_inserted_count AS "lastInsertedCount", s.last_newest_item_at AS "newestItemAt",
           s.last_duration_ms AS "durationMs",
           COALESCE(a.n24, 0)::int AS "articles24h", COALESCE(a.n7d, 0)::int AS "articles7d",
           a.last_at AS "lastArticleAt"
    FROM sources s
    LEFT JOIN (
      SELECT source_id,
             COUNT(*) FILTER (WHERE collected_at > NOW() - INTERVAL '24 hours') AS n24,
             COUNT(*) FILTER (WHERE collected_at > NOW() - INTERVAL '7 days') AS n7d,
             MAX(COALESCE(published_at, collected_at)) AS last_at
      FROM articles
      WHERE source_id IS NOT NULL
      GROUP BY source_id
    ) a ON a.source_id = s.id
    WHERE s.active = TRUE
  `);
  return result.rows;
}
