/**
 * Preenche image_url dos artigos já gravados:
 *   1) reconsulta o feed da fonte (barato, cobre os itens ainda no RSS)
 *   2) og:image da página original só para os que faltarem (timeout curto, prefixo do HTML)
 *
 * Uso: node scripts/backfill-article-images.js
 *      node scripts/backfill-article-images.js --feed-only
 *      node scripts/backfill-article-images.js --limit=200
 */
import dotenv from "dotenv";
import { pool } from "../src/db/pool.js";
import { scrapeRss, parseRssXml } from "../src/scrapers/rssScraper.js";
import { fetchTextPrefix } from "../src/httpClient.js";
import {
  extractOgImage,
  isSafeImageUrl,
  pageUrlForImage,
} from "../src/utils/articleImage.js";
import { canonicalArticleUrl } from "../src/utils/charset.js";

dotenv.config();

const feedOnly = process.argv.includes("--feed-only");
const limitArg = process.argv.find((a) => a.startsWith("--limit="));
const maxOg = limitArg ? Number(limitArg.split("=")[1]) : Infinity;
const OG_CONCURRENCY = 6;
const OG_TIMEOUT_MS = 7000;
const OG_MAX_BYTES = 65536;

function canon(url) {
  return canonicalArticleUrl(url) || String(url || "").trim();
}

async function mapPool(items, concurrency, fn) {
  const results = [];
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      results[idx] = await fn(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
  return results;
}

async function backfillFromFeeds() {
  const sources = await pool.query(
    `
    SELECT DISTINCT source_url AS "sourceUrl"
    FROM articles
    WHERE (image_url IS NULL OR image_url = '')
      AND source_url IS NOT NULL
    `,
  );
  let updated = 0;
  let feeds = 0;
  let feedErrors = 0;
  for (const row of sources.rows) {
    const sourceUrl = row.sourceUrl;
    try {
      const items = await scrapeRss(sourceUrl, { limit: 0 });
      feeds += 1;
      const withImage = items.filter((item) => item.link && item.imageUrl);
      if (withImage.length === 0) continue;
      const client = await pool.connect();
      try {
        for (const item of withImage) {
          const result = await client.query(
            `
            UPDATE articles
            SET image_url = $1
            WHERE source_url = $2
              AND (image_url IS NULL OR image_url = '')
              AND url IS NOT NULL
              AND (url = $3 OR url = $4)
            `,
            [item.imageUrl, sourceUrl, item.link, canon(item.link)],
          );
          updated += result.rowCount;
        }
      } finally {
        client.release();
      }
      console.log(`feed ${sourceUrl} items=${items.length} withImage=${withImage.length}`);
    } catch (error) {
      feedErrors += 1;
      console.error(`feed failed ${sourceUrl}: ${error.message}`);
    }
  }
  return { updated, feeds, feedErrors };
}

async function ogImageFor(articleUrl) {
  const target = pageUrlForImage(articleUrl);
  if (!target || !isSafeImageUrl(target)) return null;
  const { text, url } = await fetchTextPrefix(target, {
    timeout: OG_TIMEOUT_MS,
    maxBytes: OG_MAX_BYTES,
  });
  return extractOgImage(text, url || target);
}

async function backfillFromPages() {
  const { rows } = await pool.query(
    `
    SELECT id, url
    FROM articles
    WHERE (image_url IS NULL OR image_url = '')
      AND url IS NOT NULL
      AND url <> ''
    ORDER BY COALESCE(published_at, collected_at) DESC, id DESC
    `,
  );
  const slice = Number.isFinite(maxOg) ? rows.slice(0, maxOg) : rows;
  let updated = 0;
  let failed = 0;
  let skipped = 0;
  await mapPool(slice, OG_CONCURRENCY, async (row) => {
    try {
      const imageUrl = await ogImageFor(row.url);
      if (!imageUrl) {
        skipped += 1;
        return;
      }
      const result = await pool.query(
        `
        UPDATE articles
        SET image_url = $2
        WHERE id = $1 AND (image_url IS NULL OR image_url = '')
        `,
        [row.id, imageUrl],
      );
      if (result.rowCount) {
        updated += 1;
        if (updated % 25 === 0) console.log(`og:image updated=${updated}`);
      }
    } catch {
      failed += 1;
    }
  });
  return { considered: slice.length, updated, failed, skipped };
}

async function main() {
  const before = await pool.query(
    `
    SELECT
      count(*)::int AS total,
      count(*) FILTER (WHERE image_url IS NOT NULL AND image_url <> '')::int AS with_image
    FROM articles
    `,
  );
  console.log("before", before.rows[0]);
  const feeds = await backfillFromFeeds();
  console.log("feeds", feeds);
  const pages = feedOnly ? { skipped: true } : await backfillFromPages();
  console.log("pages", pages);
  const after = await pool.query(
    `
    SELECT
      count(*)::int AS total,
      count(*) FILTER (WHERE image_url IS NOT NULL AND image_url <> '')::int AS with_image
    FROM articles
    `,
  );
  const report = { before: before.rows[0], feeds, pages, after: after.rows[0] };
  const pct = report.after.total
    ? Math.round((report.after.with_image / report.after.total) * 1000) / 10
    : 0;
  report.percent = pct;
  console.log(JSON.stringify(report, null, 2));
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
