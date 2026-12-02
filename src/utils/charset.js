/**
 * Decodifica o corpo HTTP de feeds/páginas pelo charset real.
 *
 * O axios (Node, responseEncoding utf8) ignora o Content-Type e o
 * `<?xml encoding="ISO-8859-1"?>`. Bytes Latin-1/windows-1252 viram U+FFFD
 * (ex.: "bilhões" → "bilh�es") e o texto original se perde.
 */
const CHARSET_ALIASES = new Map([
  ["utf-8", "utf-8"],
  ["utf8", "utf-8"],
  ["utf-16", "utf-16le"],
  ["utf-16le", "utf-16le"],
  ["utf-16be", "utf-16be"],
  ["us-ascii", "utf-8"],
  ["ascii", "utf-8"],
  ["iso-8859-1", "windows-1252"],
  ["iso8859-1", "windows-1252"],
  ["iso_8859-1", "windows-1252"],
  ["iso-8859-15", "iso-8859-15"],
  ["latin1", "windows-1252"],
  ["latin-1", "windows-1252"],
  ["windows-1252", "windows-1252"],
  ["cp1252", "windows-1252"],
  ["win-1252", "windows-1252"],
]);

export function toBuffer(data) {
  if (data == null) return Buffer.alloc(0);
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (ArrayBuffer.isView(data)) {
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  }
  if (typeof data === "string") return Buffer.from(data, "utf8");
  return Buffer.from(data);
}

function normalizeCharset(label) {
  if (!label) return null;
  const key = String(label).trim().toLowerCase().replace(/['"]/g, "");
  return CHARSET_ALIASES.get(key) || (key ? key : null);
}

export function charsetFromContentType(header) {
  if (!header) return null;
  const match = String(header).match(/charset\s*=\s*["']?([^\s;"']+)/i);
  return match ? normalizeCharset(match[1]) : null;
}

export function charsetFromXmlProlog(buffer) {
  const head = toBuffer(buffer).subarray(0, 1024).toString("latin1");
  const match = head.match(/<\?xml[^>]*encoding\s*=\s*["']\s*([^"']+)\s*["']/i);
  return match ? normalizeCharset(match[1]) : null;
}

export function charsetFromHtmlMeta(buffer) {
  const head = toBuffer(buffer).subarray(0, 8192).toString("latin1");
  const charset = head.match(/<meta[^>]+charset\s*=\s*["']?\s*([^\s"'/>]+)/i);
  if (charset) return normalizeCharset(charset[1]);
  const httpEquiv = head.match(
    /<meta[^>]+http-equiv\s*=\s*["']?content-type["']?[^>]*content\s*=\s*["'][^"']*charset\s*=\s*([^\s"';]+)/i
  );
  if (httpEquiv) return normalizeCharset(httpEquiv[1]);
  const httpEquivRev = head.match(
    /<meta[^>]+content\s*=\s*["'][^"']*charset\s*=\s*([^\s"';]+)[^"']*["'][^>]*http-equiv\s*=\s*["']?content-type/i
  );
  return httpEquivRev ? normalizeCharset(httpEquivRev[1]) : null;
}

function encodingFromBom(buffer) {
  const buf = toBuffer(buffer);
  if (buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) {
    return { encoding: "utf-8", offset: 3 };
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return { encoding: "utf-16be", offset: 2 };
  }
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return { encoding: "utf-16le", offset: 2 };
  }
  return null;
}

export function isValidUtf8(buffer) {
  try {
    new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(toBuffer(buffer));
    return true;
  } catch {
    return false;
  }
}

function decodeAs(buffer, encoding, fatal) {
  return new TextDecoder(encoding, { fatal, ignoreBOM: true }).decode(toBuffer(buffer));
}

/**
 * @param {Buffer|ArrayBuffer|Uint8Array} data
 * @param {{ contentType?: string }} [options]
 * @returns {{ text: string, encoding: string }}
 */
export function decodeRemoteText(data, { contentType } = {}) {
  const buffer = toBuffer(data);
  const bom = encodingFromBom(buffer);
  if (bom) {
    return {
      text: decodeAs(buffer.subarray(bom.offset), bom.encoding, false),
      encoding: bom.encoding,
    };
  }

  const declared =
    charsetFromContentType(contentType) ||
    charsetFromXmlProlog(buffer) ||
    charsetFromHtmlMeta(buffer);

  if (declared === "utf-8") {
    if (isValidUtf8(buffer)) {
      return { text: decodeAs(buffer, "utf-8", false), encoding: "utf-8" };
    }
    return {
      text: decodeAs(buffer, "windows-1252", false),
      encoding: "windows-1252",
    };
  }

  if (declared) {
    try {
      return { text: decodeAs(buffer, declared, false), encoding: declared };
    } catch {
      // label não suportado pelo ICU: cai no fallback
    }
  }

  if (isValidUtf8(buffer)) {
    return { text: decodeAs(buffer, "utf-8", false), encoding: "utf-8" };
  }

  return {
    text: decodeAs(buffer, "windows-1252", false),
    encoding: "windows-1252",
  };
}

export function canonicalArticleUrl(raw) {
  let url = String(raw || "").trim();
  const star = url.search(/\*https?:\/\//i);
  if (star !== -1) url = url.slice(star + 1);
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    for (const key of [...parsed.searchParams.keys()]) {
      if (/^(utm_|fbclid$|gclid$|igshid$)/i.test(key)) {
        parsed.searchParams.delete(key);
      }
    }
    parsed.pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    parsed.hostname = parsed.hostname.toLowerCase();
    return parsed.toString();
  } catch {
    return url;
  }
}
