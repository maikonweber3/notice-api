/**
 * Repara title/summary já gravados com U+FFFD reconsultando o feed ou a
 * página original (pela URL). Não apaga artigos.
 *
 * Uso: node scripts/repair-feed-charset.js
 *      node scripts/repair-feed-charset.js --dry-run
 */
import { mkdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import dotenv from "dotenv";
import * as cheerio from "cheerio";
import { pool } from "../src/db/pool.js";
import { sanitizePlainText, toPlainTextOrNull } from "../src/utils/plainText.js";
import { computeArticleHash } from "../src/utils/hash.js";
import { fetchText } from "../src/httpClient.js";
import { canonicalArticleUrl } from "../src/utils/charset.js";
import { parseRssXml } from "../src/scrapers/rssScraper.js";
import { listSources } from "../src/repositories/sourcesRepository.js";

dotenv.config();

const FFFD = "\uFFFD";
const FFFD_SQL = "%\uFFFD%";
const dryRun = process.argv.includes("--dry-run");
const PAGE_DELAY_MS = 250;
const GENERIC_TITLES = new Set(
  [
    "folha de s.paulo",
    "folha de s.paulo - mercado - principal",
    "folha de s.paulo - poder - principal",
    "folha de s.paulo - mundo - principal",
    "uol cinema",
    "uol cinema - últimas notícias",
    "últimas de uol cinema",
  ].map((s) => s.toLowerCase())
);

const FFFD_WHERE = `
  title LIKE $1
  OR COALESCE(summary, '') LIKE $1
  OR COALESCE(body, '') LIKE $1
`;

function hasFffd(...parts) {
  return parts.some((part) => String(part || "").includes(FFFD));
}

function looksGeneric(title) {
  const normalized = String(title || "").trim().toLowerCase();
  if (!normalized || normalized.length < 12) return true;
  return GENERIC_TITLES.has(normalized);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function backupStamp() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  // America/Sao_Paulo-ish wall clock via locale would vary; use local box/server TZ (already set).
  return (
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-` +
    `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  );
}

function csvEscape(value) {
  if (value == null) return "";
  const text = value instanceof Date ? value.toISOString() : String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
  return text;
}

function toCsv(rows, columns) {
  const header = columns.join(",");
  const lines = rows.map((row) => columns.map((col) => csvEscape(row[col])).join(","));
  return `${header}\n${lines.join("\n")}\n`;
}

function indexFeedItems(items) {
  const byUrl = new Map();
  for (const item of items) {
    if (!item.link) continue;
    const keys = new Set([item.link.trim(), canonicalArticleUrl(item.link)]);
    for (const key of keys) {
      if (key && !byUrl.has(key)) byUrl.set(key, item);
    }
  }
  return byUrl;
}

async function loadFeedItems(sourceUrl) {
  const { text, encoding } = await fetchText(sourceUrl);
  const items = parseRssXml(text, sourceUrl).filter(
    (item) => item.title && !hasFffd(item.title, item.summary)
  );
  return { items, encoding, byUrl: indexFeedItems(items) };
}

function cleanPageTitle(title) {
  let text = sanitizePlainText(title) || String(title || "").trim();
  text = text.replace(/\s+[-–—]\s+\d{1,2}\/\d{1,2}\/\d{4}\s+[-–—].*$/, "").trim();
  text = text.replace(/\s+[-–—]\s+(economia|mercado|poder|mundo|folha)\s*$/i, "").trim();
  return text;
}

function pickMeta($, names) {
  for (const name of names) {
    const byProp = $(`meta[property="${name}"]`).attr("content");
    if (byProp) return byProp;
    const byName = $(`meta[name="${name}"]`).attr("content");
    if (byName) return byName;
  }
  return "";
}

function refreshOrCanonicalUrl(html, baseUrl) {
  const $ = cheerio.load(html);
  const refresh = $('meta[http-equiv="Refresh"], meta[http-equiv="refresh"]').attr("content") || "";
  const fromRefresh = refresh.match(/url\s*=\s*["']?([^\s"']+)/i);
  const fromScript = String(html).match(/location\.replace\(\s*["']([^"']+)["']/i);
  const candidates = [
    fromRefresh?.[1],
    fromScript?.[1],
    $("link[rel='canonical']").attr("href"),
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const resolved = new URL(candidate, baseUrl).toString();
      if (canonicalArticleUrl(resolved) !== canonicalArticleUrl(baseUrl)) return resolved;
    } catch {
      // ignora URL inválida
    }
  }
  return null;
}

async function parseArticleHtml(html, pageUrl) {
  const $ = cheerio.load(html);
  const title = cleanPageTitle(
    pickMeta($, ["og:title", "twitter:title"]) || $("title").first().text()
  );
  const summary = toPlainTextOrNull(
    pickMeta($, ["og:description", "twitter:description", "description"]),
    { maxLength: 500 }
  );
  if (!title || looksGeneric(title) || hasFffd(title, summary)) {
    return null;
  }
  return { title, summary, link: pageUrl };
}

async function extractFromPage(articleUrl) {
  const target = canonicalArticleUrl(articleUrl) || articleUrl;
  const first = await fetchText(target);
  let parsed = await parseArticleHtml(first.text, first.url || target);
  const nextUrl = refreshOrCanonicalUrl(first.text, first.url || target);
  if (nextUrl) {
    const second = await fetchText(nextUrl);
    parsed = (await parseArticleHtml(second.text, second.url || nextUrl)) || parsed;
  }
  return parsed;
}

async function updateArticle(row, title, summary) {
  const nextTitle = sanitizePlainText(title) || title;
  const providedSummary = !(summary == null || summary === "");
  let nextSummary = providedSummary
    ? toPlainTextOrNull(summary, { maxLength: 500 }) || summary
    : row.summary;
  // Página sem resumo: não recusar o título correto por causa do resumo antigo quebrado.
  if (hasFffd(nextSummary) && !providedSummary) nextSummary = null;
  if (hasFffd(nextTitle, nextSummary)) return "still_broken";
  if (nextTitle === row.title && nextSummary === row.summary) return "unchanged";

  const contentHash = computeArticleHash({
    title: nextTitle,
    link: row.url || "",
    sourceUrl: row.source_url,
    category: row.category,
  });

  if (dryRun) return "updated";

  try {
    await pool.query(
      `
      UPDATE articles
      SET title = $2, summary = $3, content_hash = $4
      WHERE id = $1
      `,
      [row.id, nextTitle, nextSummary, contentHash]
    );
    return "updated";
  } catch (error) {
    if (error && error.code === "23505") {
      await pool.query(
        `UPDATE articles SET title = $2, summary = $3 WHERE id = $1`,
        [row.id, nextTitle, nextSummary]
      );
      return "updated_hash_conflict";
    }
    throw error;
  }
}

async function main() {
  const stamp = backupStamp();
  const backupDir = existsSync("/root/backups")
    ? "/root/backups/notice-api"
    : "/tmp/notice-api-backups";
  await mkdir(backupDir, { recursive: true });

  const { rows } = await pool.query(
    `
    SELECT id, source_name, source_url, source_type, category, title, url, summary, body,
           content_hash, published_at, collected_at
    FROM articles
    WHERE ${FFFD_WHERE}
    ORDER BY source_name, id
    `,
    [FFFD_SQL]
  );

  const columns = [
    "id",
    "source_name",
    "source_url",
    "source_type",
    "category",
    "title",
    "url",
    "summary",
    "body",
    "content_hash",
    "published_at",
    "collected_at",
  ];
  const csvPath = `${backupDir}/fffd-articles-${stamp}.csv`;
  const jsonPath = `${backupDir}/fffd-articles-${stamp}.json`;
  await writeFile(csvPath, toCsv(rows, columns), "utf8");
  await writeFile(
    jsonPath,
    JSON.stringify({ stamp, count: rows.length, articles: rows }, null, 2),
    "utf8"
  );

  const beforeBySource = new Map();
  for (const row of rows) {
    const key = row.source_name || row.source_url || "(sem fonte)";
    beforeBySource.set(key, (beforeBySource.get(key) || 0) + 1);
  }

  console.log(`backup ${rows.length} rows -> ${csvPath}`);
  if (dryRun) console.log("dry-run: no updates will be written");

  const sources = await listSources({ active: true });
  const sourceByUrl = new Map(sources.map((source) => [source.sourceUrl, source]));

  const feedCache = new Map();
  async function feedFor(sourceUrl) {
    if (!sourceUrl) return { items: [], byUrl: new Map(), encoding: null, error: "no-source-url" };
    if (!feedCache.has(sourceUrl)) {
      try {
        feedCache.set(sourceUrl, await loadFeedItems(sourceUrl));
        const loaded = feedCache.get(sourceUrl);
        console.log(
          `feed ${sourceUrl} encoding=${loaded.encoding} items=${loaded.items.length}`
        );
      } catch (error) {
        console.error(`feed failed ${sourceUrl}: ${error.message}`);
        feedCache.set(sourceUrl, { items: [], byUrl: new Map(), encoding: null, error: error.message });
      }
    }
    return feedCache.get(sourceUrl);
  }

  const stats = {
    updatedFromFeed: 0,
    updatedFromPage: 0,
    hashConflict: 0,
    unchanged: 0,
    stillBroken: 0,
    leftover: 0,
    errors: 0,
  };
  const leftoverRows = [];

  for (const row of rows) {
    const sourceUrl = row.source_url || sourceByUrl.get(row.source_url)?.sourceUrl;
    try {
      const feed = await feedFor(row.source_url);
      const match =
        (row.url && (feed.byUrl.get(row.url.trim()) || feed.byUrl.get(canonicalArticleUrl(row.url)))) ||
        null;

      let status = null;
      let origin = null;
      if (match) {
        status = await updateArticle(row, match.title, match.summary);
        origin = "feed";
      }

      if (status !== "updated" && status !== "updated_hash_conflict" && row.url) {
        await sleep(PAGE_DELAY_MS);
        const page = await extractFromPage(row.url);
        if (page) {
          status = await updateArticle(row, page.title, page.summary ?? row.summary);
          origin = "page";
        }
      }

      if (status === "updated" || status === "updated_hash_conflict") {
        if (origin === "feed") stats.updatedFromFeed += 1;
        else stats.updatedFromPage += 1;
        if (status === "updated_hash_conflict") stats.hashConflict += 1;
        console.log(`ok id=${row.id} via=${origin} ${row.source_name}`);
      } else if (status === "unchanged") {
        stats.unchanged += 1;
        leftoverRows.push(row);
      } else {
        stats.stillBroken += 1;
        leftoverRows.push(row);
        console.log(`left id=${row.id} ${row.source_name} ${row.url || ""}`);
      }
    } catch (error) {
      stats.errors += 1;
      leftoverRows.push(row);
      console.error(`error id=${row.id}: ${error.message}`);
    }
  }

  const leftover = await pool.query(
    `SELECT COUNT(*)::int AS total FROM articles WHERE ${FFFD_WHERE}`,
    [FFFD_SQL]
  );
  stats.leftover = leftover.rows[0]?.total ?? leftoverRows.length;

  const leftoverBySource = new Map();
  const { rows: leftoverNow } = dryRun
    ? { rows: leftoverRows }
    : await pool.query(
        `
        SELECT source_name, count(*)::int AS n
        FROM articles
        WHERE ${FFFD_WHERE}
        GROUP BY 1
        ORDER BY n DESC
        `,
        [FFFD_SQL]
      );
  if (!dryRun) {
    for (const row of leftoverNow) leftoverBySource.set(row.source_name, row.n);
  } else {
    for (const row of leftoverRows) {
      leftoverBySource.set(row.source_name, (leftoverBySource.get(row.source_name) || 0) + 1);
    }
  }

  const report = {
    stamp,
    dryRun,
    before: rows.length,
    beforeBySource: Object.fromEntries(beforeBySource),
    recovered: stats.updatedFromFeed + stats.updatedFromPage,
    ...stats,
    leftoverBySource: Object.fromEntries(leftoverBySource),
    backup: { csv: csvPath, json: jsonPath },
  };
  const reportPath = `${backupDir}/fffd-repair-report-${stamp}.json`;
  await writeFile(reportPath, JSON.stringify(report, null, 2), "utf8");
  console.log(JSON.stringify(report, null, 2));
  console.log(`report -> ${reportPath}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
