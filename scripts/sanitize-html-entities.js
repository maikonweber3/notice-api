/**
 * Decodifica entidades HTML já gravadas em title/summary/body e
 * atualiza o content_hash para o título limpo (evita duplicar na próxima ingestão).
 * Uso: node scripts/sanitize-html-entities.js
 */
import dotenv from "dotenv";
import { pool } from "../src/db/pool.js";
import { sanitizePlainText, toPlainTextOrNull } from "../src/utils/plainText.js";
import { computeArticleHash } from "../src/utils/hash.js";

dotenv.config();

const ENTITY_SQL = String.raw`&(amp;)*(#x[0-9A-Fa-f]+|#\d+|[A-Za-z][A-Za-z0-9]+);`;

async function main() {
  const { rows } = await pool.query(
    `
    SELECT id, title, summary, body, url, source_url, category, content_hash
    FROM articles
    WHERE title ~ $1
       OR COALESCE(summary, '') ~ $1
       OR COALESCE(body, '') ~ $1
    ORDER BY id
    `,
    [ENTITY_SQL]
  );

  let updated = 0;
  let skippedConflict = 0;
  let unchanged = 0;

  for (const row of rows) {
    const title = sanitizePlainText(row.title) || row.title;
    const summary = row.summary == null ? null : toPlainTextOrNull(row.summary, { maxLength: 500 });
    const body = row.body == null ? null : sanitizePlainText(row.body) || row.body;
    const contentHash = computeArticleHash({
      title,
      link: row.url || "",
      sourceUrl: row.source_url,
      category: row.category,
    });

    if (
      title === row.title &&
      summary === row.summary &&
      body === row.body &&
      contentHash === row.content_hash
    ) {
      unchanged += 1;
      continue;
    }

    try {
      const result = await pool.query(
        `
        UPDATE articles
        SET title = $2, summary = $3, body = $4, content_hash = $5
        WHERE id = $1
        `,
        [row.id, title, summary, body, contentHash]
      );
      if (result.rowCount) updated += 1;
    } catch (error) {
      if (error && error.code === "23505") {
        // Já existe outro artigo com o hash do título limpo; só limpa o texto, mantém o hash.
        await pool.query(
          `UPDATE articles SET title = $2, summary = $3, body = $4 WHERE id = $1`,
          [row.id, title, summary, body]
        );
        skippedConflict += 1;
      } else {
        throw error;
      }
    }
  }

  const leftover = await pool.query(
    `
    SELECT COUNT(*)::int AS total
    FROM articles
    WHERE title ~ $1
       OR COALESCE(summary, '') ~ $1
       OR COALESCE(body, '') ~ $1
    `,
    [ENTITY_SQL]
  );

  console.log(
    JSON.stringify({
      scanned: rows.length,
      updated,
      hashConflictKept: skippedConflict,
      unchanged,
      leftoverWithEntities: leftover.rows[0].total,
    })
  );
  await pool.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
