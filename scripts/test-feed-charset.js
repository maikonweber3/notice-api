/**
 * Testes do decoder de charset + (opcional) feed real da Folha.
 * Uso: node scripts/test-feed-charset.js
 *      node scripts/test-feed-charset.js --live
 */
import {
  charsetFromContentType,
  charsetFromXmlProlog,
  decodeRemoteText,
  isValidUtf8,
} from "../src/utils/charset.js";

const FFFD = "\uFFFD";
let failed = 0;

function assert(name, cond, detail = "") {
  if (cond) {
    console.log(`ok  ${name}`);
  } else {
    failed += 1;
    console.error(`FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

function latin1Xml(title) {
  const body =
    `<?xml version="1.0" encoding="ISO-8859-1"?>` +
    `<rss version="2.0"><channel><item><title>${title}</title></item></channel></rss>`;
  return Buffer.from(body, "latin1");
}

// "bilhões" e "eleição" em Latin-1
const sample = "Estrangeiros retiram R$ 9 bilhões da Bolsa, com eleição";
const buf = latin1Xml(sample);

assert("xml prolog is iso-8859-1→windows-1252", charsetFromXmlProlog(buf) === "windows-1252");
assert("utf-8 view of latin1 is invalid", isValidUtf8(buf) === false);
assert("naive utf8 has U+FFFD", buf.toString("utf8").includes(FFFD));

const decoded = decodeRemoteText(buf, { contentType: "text/xml" });
assert("decodes prolog as windows-1252", decoded.encoding === "windows-1252");
assert("title kept bilhões/eleição", decoded.text.includes("bilhões") && decoded.text.includes("eleição"));
assert("no U+FFFD after decode", !decoded.text.includes(FFFD));

const headerOnly = Buffer.from("Últimas Notícias", "latin1");
const fromHeader = decodeRemoteText(headerOnly, { contentType: "text/xml;charset=ISO-8859-1" });
assert(
  "header charset ISO-8859-1",
  fromHeader.encoding === "windows-1252" && fromHeader.text === "Últimas Notícias"
);
assert(
  "charsetFromContentType maps ISO-8859-1 to windows-1252",
  charsetFromContentType("text/xml;charset=ISO-8859-1") === "windows-1252"
);

const utf8 = Buffer.from('<?xml version="1.0" encoding="UTF-8"?><rss><channel><item><title>Ação</title></item></channel></rss>', "utf8");
const utf8Decoded = decodeRemoteText(utf8, { contentType: "application/rss+xml; charset=utf-8" });
assert("utf-8 declared stays utf-8", utf8Decoded.encoding === "utf-8" && utf8Decoded.text.includes("Ação"));

const undeclaredLatin1 = Buffer.from("bilhões", "latin1");
const fallback = decodeRemoteText(undeclaredLatin1, { contentType: "text/xml" });
assert("undeclared invalid utf-8 falls back to windows-1252", fallback.encoding === "windows-1252" && fallback.text === "bilhões");

const live = process.argv.includes("--live");
if (live) {
  const { scrapeRss, parseRssXml } = await import("../src/scrapers/rssScraper.js");
  const url = "https://feeds.folha.uol.com.br/mercado/rss091.xml";
  const items = await scrapeRss(url, { limit: 0 });
  const fffd = items.filter((item) => (item.title + (item.summary || "")).includes(FFFD));
  assert("live Folha Mercado returned items", items.length > 0, `count=${items.length}`);
  assert("live Folha Mercado has no U+FFFD", fffd.length === 0, `broken=${fffd.length}`);
  const accent = items.find((item) => /[áàâãéêíóôõúçÁÀÂÃÉÊÍÓÔÕÚÇ]/.test(item.title));
  assert("live Folha Mercado has a correctly accented title", Boolean(accent), accent ? accent.title : "none");
  if (accent) console.log("  sample:", accent.title);
  // parseRssXml should see the same charset if we re-fetch via scrapeRss already decoded
  console.log(`  items=${items.length}`);
}

if (failed) {
  console.error(`\n${failed} test(s) failed`);
  process.exit(1);
}
console.log("\nall tests passed");
