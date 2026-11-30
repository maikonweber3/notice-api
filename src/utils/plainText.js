import * as cheerio from "cheerio";

const NAMED_ENTITIES = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00A0",
  iexcl: "\u00A1",
  cent: "\u00A2",
  pound: "\u00A3",
  yen: "\u00A5",
  sect: "\u00A7",
  copy: "\u00A9",
  reg: "\u00AE",
  deg: "\u00B0",
  plusmn: "\u00B1",
  acute: "\u00B4",
  para: "\u00B6",
  middot: "\u00B7",
  cedil: "\u00B8",
  ordm: "\u00BA",
  raquo: "\u00BB",
  laquo: "\u00AB",
  not: "\u00AC",
  shy: "\u00AD",
  macr: "\u00AF",
  sup1: "\u00B9",
  sup2: "\u00B2",
  sup3: "\u00B3",
  frac14: "\u00BC",
  frac12: "\u00BD",
  frac34: "\u00BE",
  iquest: "\u00BF",
  times: "\u00D7",
  divide: "\u00F7",
  oelig: "\u0153",
  OElig: "\u0152",
  scaron: "\u0161",
  Scaron: "\u0160",
  yuml: "\u00FF",
  circ: "\u02C6",
  tilde: "\u02DC",
  ensp: "\u2002",
  emsp: "\u2003",
  thinsp: "\u2009",
  zwnj: "\u200C",
  zwj: "\u200D",
  lrm: "\u200E",
  rlm: "\u200F",
  ndash: "\u2013",
  mdash: "\u2014",
  lsquo: "\u2018",
  rsquo: "\u2019",
  sbquo: "\u201A",
  ldquo: "\u201C",
  rdquo: "\u201D",
  bdquo: "\u201E",
  dagger: "\u2020",
  Dagger: "\u2021",
  permil: "\u2030",
  lsaquo: "\u2039",
  rsaquo: "\u203A",
  euro: "\u20AC",
  hellip: "\u2026",
  bull: "\u2022",
  trade: "\u2122",
  minus: "\u2212",
  aacute: "\u00E1",
  Aacute: "\u00C1",
  agrave: "\u00E0",
  Agrave: "\u00C0",
  acirc: "\u00E2",
  Acirc: "\u00C2",
  atilde: "\u00E3",
  Atilde: "\u00C3",
  auml: "\u00E4",
  Auml: "\u00C4",
  aring: "\u00E5",
  Aring: "\u00C5",
  aelig: "\u00E6",
  AElig: "\u00C6",
  ccedil: "\u00E7",
  Ccedil: "\u00C7",
  eacute: "\u00E9",
  Eacute: "\u00C9",
  egrave: "\u00E8",
  Egrave: "\u00C8",
  ecirc: "\u00EA",
  Ecirc: "\u00CA",
  euml: "\u00EB",
  Euml: "\u00CB",
  iacute: "\u00ED",
  Iacute: "\u00CD",
  igrave: "\u00EC",
  Igrave: "\u00CC",
  icirc: "\u00EE",
  Icirc: "\u00CE",
  iuml: "\u00EF",
  Iuml: "\u00CF",
  ntilde: "\u00F1",
  Ntilde: "\u00D1",
  oacute: "\u00F3",
  Oacute: "\u00D3",
  ograve: "\u00F2",
  Ograve: "\u00D2",
  ocirc: "\u00F4",
  Ocirc: "\u00D4",
  otilde: "\u00F5",
  Otilde: "\u00D5",
  ouml: "\u00F6",
  Ouml: "\u00D6",
  oslash: "\u00F8",
  Oslash: "\u00D8",
  uacute: "\u00FA",
  Uacute: "\u00DA",
  ugrave: "\u00F9",
  Ugrave: "\u00D9",
  ucirc: "\u00FB",
  Ucirc: "\u00DB",
  uuml: "\u00FC",
  Uuml: "\u00DC",
  yacute: "\u00FD",
  Yacute: "\u00DD",
  szlig: "\u00DF",
};

const ENTITY_RE = /&(?:#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]+);/g;

function decodeNumericOrNamed(entity) {
  const inner = entity.slice(1, -1);
  if (inner[0] === "#") {
    const code =
      inner[1] === "x" || inner[1] === "X"
        ? Number.parseInt(inner.slice(2), 16)
        : Number.parseInt(inner.slice(1), 10);
    if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) return entity;
    if (code === 0 || (code >= 0xd800 && code <= 0xdfff)) return entity;
    try {
      return String.fromCodePoint(code);
    } catch {
      return entity;
    }
  }
  return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, inner)
    ? NAMED_ENTITIES[inner]
    : entity;
}

function decodeHtmlEntitiesOnce(text) {
  return text.replace(ENTITY_RE, decodeNumericOrNamed);
}

/**
 * Decodifica entidades HTML nomeadas, decimais e hexadecimais, inclusive
 * em camadas (ex.: &amp;#039; → &#039; → ').
 */
export function decodeHtmlEntities(value) {
  let text = String(value ?? "");
  if (!text) return text;
  for (let i = 0; i < 5; i += 1) {
    const next = decodeHtmlEntitiesOnce(text);
    if (next === text) break;
    text = next;
  }
  return text;
}

function collapseWhitespace(text) {
  return text.replace(/\u00A0/g, " ").replace(/\s+/g, " ").trim();
}

function stripTags(text) {
  if (!/<[a-z/!?]/i.test(text)) return text;
  const $ = cheerio.load(text, { decodeEntities: true });
  $("script, style, noscript").remove();
  return $.root().text();
}

/**
 * Texto plano seguro para título/resumo: decodifica entidades, remove tags
 * e normaliza espaços. Não introduz HTML — adequado para JSON e React text.
 */
export function sanitizePlainText(value) {
  if (value == null) return "";
  const raw = String(value).trim();
  if (!raw) return "";
  const decoded = decodeHtmlEntities(raw);
  return collapseWhitespace(stripTags(decoded));
}

/**
 * Converte HTML/markup (RSS description, Atom content) em texto simples.
 * Também decodifica entidades quando o valor já é texto (sem tags).
 */
export function toPlainText(value) {
  return sanitizePlainText(value);
}

export function toPlainTextOrNull(value, { maxLength } = {}) {
  const text = toPlainText(value);
  if (!text) return null;
  if (maxLength && text.length > maxLength) {
    return `${text.slice(0, maxLength - 1).trim()}…`;
  }
  return text;
}

export function hasRawHtmlEntities(value) {
  return typeof value === "string" && /&(?:#x[0-9a-fA-F]+|#\d+|[a-zA-Z][a-zA-Z0-9]+);/.test(value);
}
