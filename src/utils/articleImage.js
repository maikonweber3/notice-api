/**
 * Extrai e normaliza a URL da imagem de um item RSS/Atom ou de uma página HTML.
 * Prioridade: enclosure de imagem, media:content/thumbnail, itunes:image,
 * <img> no description/content:encoded. og:image fica a cargo de
 * extractOgImage() quando o feed não traz figura (e só quando é barato).
 */
import { canonicalArticleUrl } from "./charset.js";

const MAX_URL_LENGTH = 2000;
const IMAGE_EXT = /\.(?:jpe?g|png|webp|gif|avif)(?:$|[?#])/i;
const SKIP_PATH = /(?:favicon|sprite|pixel|spacer|tracking|1x1|badge|emoji|feed-icon|rss[-_.]?icon|apple-touch|toc-oferta|placeholder|blank\.gif|transparent)/i;
const SKIP_SIZE = /(?:[_-](?:16|24|32|64)(?:x\1)?(?:[_-]|\.|$))/i;

const PRIVATE_HOST = /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|::1|\[::1\])/i;

function isPrivateHostname(hostname) {
  const host = String(hostname || "").toLowerCase();
  if (PRIVATE_HOST.test(host)) return true;
  const m = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (m) {
    const a = Number(m[1]);
    const b = Number(m[2]);
    if (a === 172 && b >= 16 && b <= 31) return true;
  }
  return false;
}

function decodeUrlEntities(value) {
  return String(value || "")
    .replace(/&amp;/g, "&")
    .replace(/&#0*38;/g, "&")
    .replace(/&#x0*26;/gi, "&")
    .replace(/&quot;/g, "\"")
    .replace(/&#(?:x[0-9a-f]+|\d+);/gi, (entity) => {
      try {
        const inner = entity.slice(2, -1);
        const code = inner.startsWith("x") || inner.startsWith("X")
          ? Number.parseInt(inner.slice(1), 16)
          : Number.parseInt(inner, 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : entity;
      } catch {
        return entity;
      }
    })
    .trim();
}

export function isSafeImageUrl(raw, { allowHttp = true } = {}) {
  if (!raw || typeof raw !== "string") return false;
  const text = decodeUrlEntities(raw);
  if (text.length > MAX_URL_LENGTH) return false;
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:" && !(allowHttp && parsed.protocol === "http:")) {
    return false;
  }
  if (!parsed.hostname || isPrivateHostname(parsed.hostname)) return false;
  return true;
}

export function normalizeImageUrl(raw, baseUrl) {
  if (!raw) return null;
  const text = decodeUrlEntities(raw);
  if (!text || text.startsWith("data:") || text.startsWith("javascript:")) return null;
  let resolved = text;
  try {
    resolved = new URL(text, baseUrl || undefined).toString();
  } catch {
    return null;
  }
  if (!isSafeImageUrl(resolved)) return null;
  if (SKIP_PATH.test(resolved)) return null;
  return resolved;
}

function normalizeArray(value) {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
}

function attr(node, ...keys) {
  if (node == null) return "";
  if (typeof node === "string") return node;
  if (typeof node !== "object") return "";
  for (const key of keys) {
    if (node[key] != null && node[key] !== "") return node[key];
  }
  if (node["#text"]) return node["#text"];
  return "";
}

function isImageType(type) {
  const t = String(type || "").toLowerCase();
  return t.startsWith("image/") && !t.includes("svg+xml") && t !== "image/svg";
}

function numericAttr(node, ...keys) {
  for (const key of keys) {
    const n = Number(attr(node, key));
    if (Number.isFinite(n) && n > 0) return n;
  }
  return 0;
}

function looksTiny(url, width, height) {
  if ((width && width < 64) || (height && height < 64)) return true;
  if (SKIP_SIZE.test(url)) return true;
  return false;
}

function scoreCandidate(url, { width = 0, height = 0, source = "" } = {}) {
  let score = 20;
  if (IMAGE_EXT.test(url)) score += 15;
  if (isImageType(source)) score += 10;
  if (width >= 400 || height >= 300) score += 25;
  else if (width >= 200 || height >= 150) score += 12;
  if (/\/(?:uploads|images|photos|media|wp-content|img)\//i.test(url)) score += 8;
  if (/(?:og|hero|featured|cover|full)/i.test(url)) score += 8;
  if (looksTiny(url, width, height)) score -= 40;
  if (/\.(?:svg)(?:$|[?#])/i.test(url)) score -= 15;
  if (source === "enclosure") score += 12;
  if (source === "media:content") score += 16;
  if (source === "media:thumbnail") score += 6;
  if (source === "itunes:image") score += 8;
  if (source === "html-img") score += 4;
  if (source === "og:image") score += 18;
  return score;
}

function pushCandidate(list, url, meta, baseUrl) {
  const normalized = normalizeImageUrl(url, baseUrl);
  if (!normalized) return;
  const width = meta.width || 0;
  const height = meta.height || 0;
  if (looksTiny(normalized, width, height) && (width || height)) return;
  list.push({
    url: normalized,
    score: scoreCandidate(normalized, { ...meta, width, height }),
  });
}

function collectFromNodes(list, value, source, baseUrl) {
  for (const node of normalizeArray(value)) {
    const url = attr(node, "url", "href", "src");
    const type = attr(node, "type", "medium");
    if (type && !isImageType(type) && type !== "image") continue;
    pushCandidate(
      list,
      url,
      {
        source,
        width: numericAttr(node, "width", "media:width"),
        height: numericAttr(node, "height", "media:height"),
      },
      baseUrl,
    );
  }
}

function collectFromHtml(list, html, baseUrl) {
  if (!html) return;
  const text = String(html);
  const re = /<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi;
  let match;
  while ((match = re.exec(text))) {
    const tag = match[0];
    const width = Number((tag.match(/\bwidth\s*=\s*["']?(\d+)/i) || [])[1]) || 0;
    const height = Number((tag.match(/\bheight\s*=\s*["']?(\d+)/i) || [])[1]) || 0;
    pushCandidate(list, match[1], { source: "html-img", width, height }, baseUrl);
  }
}

/**
 * @param {object} item  item/entry já parseado pelo fast-xml-parser
 * @param {string} [baseUrl]  URL do feed ou do artigo, para resolver caminhos relativos
 * @returns {string|null}
 */
export function extractImageFromRssItem(item, baseUrl) {
  if (!item || typeof item !== "object") return null;
  const list = [];
  collectFromNodes(list, item.enclosure, "enclosure", baseUrl);
  collectFromNodes(
    list,
    item["media:content"] || item["media:group"]?.["media:content"],
    "media:content",
    baseUrl,
  );
  collectFromNodes(
    list,
    item["media:thumbnail"] || item["media:group"]?.["media:thumbnail"],
    "media:thumbnail",
    baseUrl,
  );
  collectFromNodes(list, item["itunes:image"], "itunes:image", baseUrl);
  collectFromNodes(list, item.image, "itunes:image", baseUrl);

  const htmlParts = [
    item.description,
    item["content:encoded"],
    item.content,
    item.summary,
  ]
    .map((part) => {
      if (part == null) return "";
      if (typeof part === "string") return part;
      if (typeof part === "object" && part["#text"]) return String(part["#text"]);
      return String(part);
    })
    .join("\n");
  collectFromHtml(list, htmlParts, baseUrl);

  if (list.length === 0) return null;
  list.sort((a, b) => b.score - a.score);
  return list[0].score > 0 ? list[0].url : null;
}

export function extractOgImage(html, baseUrl) {
  if (!html) return null;
  const text = String(html);
  const patterns = [
    /<meta[^>]+(?:property|name)=["']og:image(?::secure_url)?["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']og:image(?::secure_url)?["']/i,
    /<meta[^>]+(?:property|name)=["']twitter:image(?::src)?["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']twitter:image(?::src)?["']/i,
    /<link[^>]+rel=["']image_src["'][^>]+href=["']([^"']+)["']/i,
  ];
  for (const re of patterns) {
    const match = text.match(re);
    if (match?.[1]) {
      const url = normalizeImageUrl(match[1], baseUrl);
      if (url) return url;
    }
  }
  return null;
}

export function pageUrlForImage(articleUrl) {
  return canonicalArticleUrl(articleUrl) || articleUrl || null;
}
