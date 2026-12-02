/**
 * Testes do extrator de imagens + (opcional) feeds reais.
 * Uso: node scripts/test-article-image.js
 *      node scripts/test-article-image.js --live
 */
import { XMLParser } from "fast-xml-parser";
import {
  extractImageFromRssItem,
  extractOgImage,
  isSafeImageUrl,
  normalizeImageUrl,
} from "../src/utils/articleImage.js";

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "",
  processEntities: { enabled: true, maxTotalExpansions: 1000, maxExpandedLength: 100000, maxExpansionDepth: 8 },
});
let failed = 0;

function assert(name, cond, detail = "") {
  if (cond) console.log(`ok  ${name}`);
  else {
    failed += 1;
    console.error(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function firstItem(xml) {
  const parsed = parser.parse(xml);
  return parsed?.rss?.channel?.item;
}

const enclosureXml = `<?xml version="1.0"?><rss version="2.0"><channel><item>
<title>A</title>
<link>https://example.com/a</link>
<enclosure url="https://cdn.example.com/photo.jpg" type="image/jpeg" length="123"/>
</item></channel></rss>`;
assert(
  "enclosure image",
  extractImageFromRssItem(firstItem(enclosureXml), "https://example.com/feed.xml") ===
    "https://cdn.example.com/photo.jpg",
);

const mediaXml = `<?xml version="1.0"?><rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel><item>
<title>B</title>
<link>https://example.com/b</link>
<media:thumbnail url="https://cdn.example.com/thumb-64x64.png" width="64" height="64"/>
<media:content url="https://s2-g1.glbimg.com/hero.jpg" medium="image" width="1200" height="675"/>
</item></channel></rss>`;
assert(
  "prefers large media:content over tiny thumbnail",
  extractImageFromRssItem(firstItem(mediaXml)) === "https://s2-g1.glbimg.com/hero.jpg",
);

const htmlXml = `<?xml version="1.0"?><rss version="2.0"><channel><item>
<title>C</title>
<link>https://tangerina.uol.com.br/foo/</link>
<description><![CDATA[<img src='https://conteudo.imguol.com.br/c/foto.jpg' align="left" /> resumo]]></description>
</item></channel></rss>`;
assert(
  "img inside description CDATA",
  extractImageFromRssItem(firstItem(htmlXml)) === "https://conteudo.imguol.com.br/c/foto.jpg",
);

const themeXml = `<?xml version="1.0"?><rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel><item>
<title>D</title>
<link>https://tecnoblog.net/p/</link>
<media:thumbnail url="https://tecnoblog.net/wp-content/themes/tb/blocks/toc-oferta/img/ml.png" />
<media:content url="https://tecnoblog.net/wp-content/uploads/2026/12/noticia.jpg" medium="image" width="1200"/>
</item></channel></rss>`;
assert(
  "skips theme/icon thumbnail",
  extractImageFromRssItem(firstItem(themeXml)) ===
    "https://tecnoblog.net/wp-content/uploads/2026/12/noticia.jpg",
);

const entities = normalizeImageUrl(
  "https://platform.theverge.com/photo.jpg?quality=90&#038;strip=all",
);
assert("decodes &#038; in url", entities.includes("quality=90&strip=all"));

assert("rejects javascript url", isSafeImageUrl("javascript:alert(1)") === false);
assert("rejects localhost", isSafeImageUrl("https://127.0.0.1/a.jpg") === false);
assert("accepts https image", isSafeImageUrl("https://img.example.com/a.webp") === true);

const og = extractOgImage(
  `<html><head><meta property="og:image" content="https://www1.folha.uol.com.br/foto.jpg"></head></html>`,
  "https://www1.folha.uol.com.br/x",
);
assert("og:image from html", og === "https://www1.folha.uol.com.br/foto.jpg");

if (process.argv.includes("--live")) {
  const { scrapeRss } = await import("../src/scrapers/rssScraper.js");
  const samples = [
    ["g1", "https://g1.globo.com/rss/g1/"],
    ["tecnoblog", "https://tecnoblog.net/feed/"],
    ["uol cinema", "https://rss.uol.com.br/feed/cinema.xml"],
  ];
  for (const [name, url] of samples) {
    const items = await scrapeRss(url, { limit: 0 });
    const withImg = items.filter((i) => i.imageUrl);
    assert(
      `live ${name} has images`,
      withImg.length > 0,
      `${withImg.length}/${items.length}`,
    );
    console.log(`  ${name}: ${withImg.length}/${items.length} sample=${withImg[0]?.imageUrl || "-"}`);
  }
}

if (failed) {
  console.error(`\n${failed} test(s) failed`);
  process.exit(1);
}
console.log("\nall tests passed");
