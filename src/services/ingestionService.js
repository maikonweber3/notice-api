import { scrapeRss } from "../scrapers/rssScraper.js";
import { scrapeHtml } from "../scrapers/htmlScraper.js";
import { computeArticleHash } from "../utils/hash.js";
import { insertArticles, fillMissingArticleImages } from "../repositories/articlesRepository.js";
import { deactivateSources, listSources, recordSourceCheck, upsertSources } from "../repositories/sourcesRepository.js";
import { newestItemDate, sanitizeErrorMessage } from "../utils/sourceHealth.js";
import { defaultSources, retiredSources } from "../sources/catalog.js";
import { sanitizePlainText, toPlainTextOrNull } from "../utils/plainText.js";
import { runArticleCleanup } from "./cleanupService.js";

export async function ensureDefaultSources() {
  await upsertSources(defaultSources);
  await deactivateSources(retiredSources);
}

export async function runIngestion({ category } = {}) {
  const sources = await listSources({ active: true, category });
  let processedSources = 0;
  let collected = 0;
  let inserted = 0;
  let imagesUpdated = 0;
  const failures = [];

  for (const source of sources) {
    const startedAt = Date.now();
    try {
      let rows = [];
      if (source.sourceType === "rss") {
        rows = await scrapeRss(source.sourceUrl);
      } else {
        rows = await scrapeHtml(source.sourceUrl, source.selector || "article h2, h2, h3");
      }

      const normalized = rows.map((item) => ({
        sourceId: source.id,
        sourceType: source.sourceType,
        sourceName: source.name,
        sourceUrl: source.sourceUrl,
        category: source.category,
        title: sanitizePlainText(item.title) || item.title,
        url: item.link || null,
        summary: toPlainTextOrNull(item.summary, { maxLength: 500 }),
        imageUrl: item.imageUrl || null,
        publishedAt: item.publishedAt || null,
        collectedAt: item.collectedAt,
        contentHash: computeArticleHash({
          title: sanitizePlainText(item.title) || item.title,
          link: item.link || "",
          sourceUrl: source.sourceUrl,
          category: source.category,
        }),
      }));

      const result = await insertArticles(normalized);
      const imagePairs = normalized
        .filter((item) => item.url && item.imageUrl)
        .map((item) => ({ url: item.url, category: item.category, imageUrl: item.imageUrl }));
      if (imagePairs.length > 0) {
        imagesUpdated += await fillMissingArticleImages(imagePairs);
      }
      processedSources += 1;
      collected += normalized.length;
      inserted += result.inserted;
      await recordSourceCheck(source.id, {
        ok: true,
        itemCount: normalized.length,
        insertedCount: result.inserted,
        newestItemAt: newestItemDate(normalized),
        durationMs: Date.now() - startedAt,
      });
    } catch (error) {
      failures.push({ source: source.sourceUrl, message: error.message });
      await recordSourceCheck(source.id, {
        ok: false,
        error: sanitizeErrorMessage(error.message),
        durationMs: Date.now() - startedAt,
      });
    }
  }

  const ingestion = {
    processedSources,
    collected,
    inserted,
    imagesUpdated,
    failures,
  };

  const cleanup = await runArticleCleanup();

  return { ...ingestion, cleanup };
}
