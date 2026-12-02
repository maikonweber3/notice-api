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

/**
 * Baixa o corpo como bytes e decodifica pelo charset do header, do prólogo XML
 * ou do meta HTML (com fallback windows-1252 se o UTF-8 for inválido).
 */
export async function fetchText(url, { headers } = {}) {
  const response = await httpClient.get(url, {
    responseType: "arraybuffer",
    transformResponse: [(data) => data],
    headers,
  });
  const buffer = toBuffer(response.data);
  const contentType =
    response.headers?.["content-type"] || response.headers?.["Content-Type"] || "";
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
