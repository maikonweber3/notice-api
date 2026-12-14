/**
 * Saúde das fontes — regras puras (testáveis sem banco).
 *
 * Status:
 *  - "pending": ainda não passou por uma coleta desde que o monitoramento existe
 *  - "error":   a última coleta falhou (HTTP, timeout, XML inválido…)
 *  - "empty":   o feed respondeu, mas sem nenhum item
 *  - "stale":   o feed responde, mas o item mais novo tem mais de STALE_DAYS dias
 *  - "ok":      respondeu com itens recentes
 */
export const STALE_DAYS = 7;
export const STATUS_ORDER = ["error", "empty", "stale", "pending", "ok"];

const DAY_MS = 24 * 3600 * 1000;

function toMs(value) {
  if (!value) return null;
  const ms = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

export function classifySource(src, now = Date.now()) {
  const checked = toMs(src.lastCheckedAt);
  if (checked == null) return "pending";
  if ((src.consecutiveFailures ?? 0) > 0) return "error";
  if (src.lastItemCount === 0) return "empty";
  // Data do item mais novo do feed; se o feed não tem datas, cai no último artigo no banco.
  const newest = toMs(src.newestItemAt) ?? toMs(src.lastArticleAt);
  if (newest != null && now - newest > STALE_DAYS * DAY_MS) return "stale";
  return "ok";
}

/** Mensagem de erro curta e sem quebras de linha, para gravar e exibir. */
export function sanitizeErrorMessage(message, max = 300) {
  const text = String(message ?? "erro desconhecido")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "erro desconhecido";
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Maior data válida (não futura além de 1 dia) entre os itens coletados. */
export function newestItemDate(rows, now = Date.now()) {
  let best = null;
  for (const row of rows || []) {
    const ms = toMs(row?.publishedAt);
    if (ms == null || ms > now + DAY_MS) continue;
    if (best == null || ms > best) best = ms;
  }
  return best == null ? null : new Date(best);
}

export function summarize(items) {
  const summary = { total: items.length, ok: 0, stale: 0, empty: 0, error: 0, pending: 0 };
  for (const it of items) summary[it.status] = (summary[it.status] ?? 0) + 1;
  return summary;
}

export function sortByStatus(items) {
  const rank = (s) => {
    const i = STATUS_ORDER.indexOf(s);
    return i === -1 ? STATUS_ORDER.length : i;
  };
  return [...items].sort(
    (a, b) =>
      rank(a.status) - rank(b.status) ||
      String(a.category).localeCompare(String(b.category)) ||
      String(a.name).localeCompare(String(b.name), "pt-BR"),
  );
}
