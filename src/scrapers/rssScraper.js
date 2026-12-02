import { XMLParser } from "fast-xml-parser";
import { fetchText } from "../httpClient.js";
import { sanitizePlainText, toPlainTextOrNull } from "../utils/plainText.js";
import { extractImageFromRssItem } from "../utils/articleImage.js";
import { config } from "../config.js";

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "",
  // Feeds grandes (Folha, Guardian, Dev.to, CISA...) usam muitas entidades; o limite
  // padrão (1000) derrubava a coleta. Mantém limites de tamanho contra "billion laughs".
  processEntities: {
    enabled: true,
    maxTotalExpansions: 100000,
    maxExpandedLength: 5_000_000,
    maxExpansionDepth: 10,
  },
});

function normalizeArray(value) {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

function pickText(value) {
  if (!value) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "object" && "#text" in value) return String(value["#text"]).trim();
  return String(value).trim();
}

function toIsoDate(value) {
  const text = pickText(value);
  if (!text) return null;
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function mapRssItems(xml, feedUrl = "") {
  const parsed = parser.parse(xml);
  const now = new Date().toISOString();

  const channelItems = normalizeArray(parsed?.rss?.channel?.item);
  const atomEntries = normalizeArray(parsed?.feed?.entry);

  const rssResults = channelItems.map((item) => {
    const link = pickText(item?.link);
    return {
      sourceType: "rss",
      source: null,
      title: sanitizePlainText(pickText(item?.title)),
      link,
      summary: toPlainTextOrNull(pickText(item?.description), { maxLength: 500 }),
      imageUrl: extractImageFromRssItem(item, link || feedUrl),
      publishedAt: toIsoDate(item?.pubDate),
      collectedAt: now,
    };
  });

  const atomResults = atomEntries.map((entry) => {
    const links = normalizeArray(entry?.link);
    const firstHref = links.find((l) => l?.href)?.href || pickText(links[0]) || "";
    return {
      sourceType: "rss",
      source: null,
      title: sanitizePlainText(pickText(entry?.title)),
      link: pickText(firstHref),
      summary: toPlainTextOrNull(
        pickText(entry?.summary) || pickText(entry?.content),
        { maxLength: 500 }
      ),
      imageUrl: extractImageFromRssItem(entry, firstHref || feedUrl),
      publishedAt: toIsoDate(entry?.updated) || toIsoDate(entry?.published),
      collectedAt: now,
    };
  });

  return [...rssResults, ...atomResults].filter((item) => item.title);
}

export async function scrapeRss(feedUrl, { limit = config.rssMaxItemsPerFeed } = {}) {
  const { text: xml } = await fetchText(feedUrl);
  const items = mapRssItems(xml, feedUrl)
    .map((item) => ({ ...item, source: feedUrl }))
    .sort((a, b) => String(b.publishedAt || "").localeCompare(String(a.publishedAt || "")));
  const max = Number(limit);
  return Number.isFinite(max) && max > 0 ? items.slice(0, max) : items;
}

/** Parseia um XML de feed já decodificado (reparo / testes), sem limite. */
export function parseRssXml(xml, feedUrl = "") {
  return mapRssItems(xml, feedUrl).map((item) => ({ ...item, source: feedUrl }));
}
