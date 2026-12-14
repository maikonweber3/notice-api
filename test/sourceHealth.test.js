import test from "node:test";
import assert from "node:assert/strict";
import { classifySource, sanitizeErrorMessage, newestItemDate, summarize, sortByStatus } from "../src/utils/sourceHealth.js";

const NOW = Date.parse("2026-12-14T12:00:00Z");
const daysAgo = (d) => new Date(NOW - d * 86400000).toISOString();

test("pendente quando nunca foi verificada", () => {
  assert.equal(classifySource({ lastCheckedAt: null }, NOW), "pending");
});

test("erro quando a última coleta falhou", () => {
  assert.equal(classifySource({ lastCheckedAt: daysAgo(0), consecutiveFailures: 2, lastItemCount: 10, newestItemAt: daysAgo(0) }, NOW), "error");
});

test("vazia quando respondeu sem itens", () => {
  assert.equal(classifySource({ lastCheckedAt: daysAgo(0), consecutiveFailures: 0, lastItemCount: 0 }, NOW), "empty");
});

test("desatualizada quando o item mais novo tem mais de 7 dias", () => {
  assert.equal(classifySource({ lastCheckedAt: daysAgo(0), consecutiveFailures: 0, lastItemCount: 5, newestItemAt: daysAgo(9) }, NOW), "stale");
  assert.equal(classifySource({ lastCheckedAt: daysAgo(0), consecutiveFailures: 0, lastItemCount: 5, newestItemAt: daysAgo(2) }, NOW), "ok");
});

test("sem data no feed usa o último artigo do banco", () => {
  assert.equal(classifySource({ lastCheckedAt: daysAgo(0), lastItemCount: 5, newestItemAt: null, lastArticleAt: daysAgo(10) }, NOW), "stale");
  assert.equal(classifySource({ lastCheckedAt: daysAgo(0), lastItemCount: 5, newestItemAt: null, lastArticleAt: null }, NOW), "ok");
});

test("sanitizeErrorMessage remove quebras e limita o tamanho", () => {
  assert.equal(sanitizeErrorMessage("Request failed\nwith status 403"), "Request failed with status 403");
  assert.equal(sanitizeErrorMessage(""), "erro desconhecido");
  assert.equal(sanitizeErrorMessage("x".repeat(500)).length, 300);
});

test("newestItemDate ignora datas inválidas e futuras", () => {
  const rows = [{ publishedAt: daysAgo(3) }, { publishedAt: "lixo" }, { publishedAt: daysAgo(-5) }, { publishedAt: null }, { publishedAt: daysAgo(1) }];
  assert.equal(newestItemDate(rows, NOW).toISOString(), daysAgo(1));
  assert.equal(newestItemDate([], NOW), null);
});

test("summarize e sortByStatus", () => {
  const items = [
    { name: "B", category: "x", status: "ok" },
    { name: "A", category: "x", status: "error" },
    { name: "C", category: "a", status: "ok" },
  ];
  assert.deepEqual(summarize(items), { total: 3, ok: 2, stale: 0, empty: 0, error: 1, pending: 0 });
  assert.deepEqual(sortByStatus(items).map((i) => i.name), ["A", "C", "B"]);
});
