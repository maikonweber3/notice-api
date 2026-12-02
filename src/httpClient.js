import axios from "axios";
import { config } from "./config.js";
import { decodeRemoteText, toBuffer } from "./utils/charset.js";

export const httpClient = axios.create({
  timeout: config.requestTimeoutMs,
  headers: {
    "User-Agent": config.userAgent,
    Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  },
});

function contentTypeOf(headers) {
  return headers?.["content-type"] || headers?.["Content-Type"] || "";
}

/**
 * Baixa o corpo como bytes e decodifica pelo charset do header, do prólogo XML
 * ou do meta HTML (com fallback windows-1252 se o UTF-8 for inválido).
 */
export async function fetchText(url, { headers, timeout } = {}) {
  const response = await httpClient.get(url, {
    responseType: "arraybuffer",
    transformResponse: [(data) => data],
    headers,
    timeout: timeout || config.requestTimeoutMs,
  });
  const buffer = toBuffer(response.data);
  const contentType = contentTypeOf(response.headers);
  const { text, encoding } = decodeRemoteText(buffer, { contentType });
  return {
    text,
    encoding,
    contentType,
    status: response.status,
    headers: response.headers,
    buffer,
    url: response.request?.res?.responseUrl || url,
  };
}

/**
 * Baixa só o prefixo do documento (para og:image no <head>), sem esperar o HTML inteiro.
 */
export async function fetchTextPrefix(url, { headers, timeout = 8000, maxBytes = 65536 } = {}) {
  const response = await httpClient.get(url, {
    responseType: "stream",
    headers,
    timeout,
    maxRedirects: 5,
  });
  const chunks = [];
  let size = 0;
  const stream = response.data;
  try {
    await new Promise((resolve, reject) => {
      const onData = (chunk) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        const room = maxBytes - size;
        if (room <= 0) {
          stream.destroy();
          resolve();
          return;
        }
        chunks.push(room >= buf.length ? buf : buf.subarray(0, room));
        size += Math.min(room, buf.length);
        if (size >= maxBytes) {
          stream.destroy();
          resolve();
        }
      };
      stream.on("data", onData);
      stream.once("end", resolve);
      stream.once("error", (err) => {
        if (size > 0 && (err.message || "").includes("aborted")) resolve();
        else reject(err);
      });
    });
  } catch (error) {
    stream.destroy();
    if (chunks.length === 0) throw error;
  }
  const buffer = Buffer.concat(chunks, size);
  const contentType = contentTypeOf(response.headers);
  const { text, encoding } = decodeRemoteText(buffer, { contentType });
  return {
    text,
    encoding,
    contentType,
    status: response.status,
    headers: response.headers,
    buffer,
    url: response.request?.res?.responseUrl || url,
  };
}
