import test from "node:test";
import assert from "node:assert/strict";
import { computeTrending, titleWords, foldWord } from "../src/utils/trending.js";

const NOW = Date.parse("2026-12-03T15:00:00Z");
const h = (hours) => NOW - hours * 3600 * 1000;
let seq = 1;
const doc = (source, title, hoursAgo, extra = {}) => ({
  id: seq++, source, category: "tecnologia", title, ts: h(hoursAgo), ...extra,
});

// Base de comparação: assuntos variados para o IDF funcionar
function filler(n, hoursAgoStart = 30, spread = 100) {
  const topics = ["campeonato rodada gols", "receita bolo cenoura", "clima chuva frente", "filme estreia cinema", "dolar juros mercado", "jogo lancamento console"];
  return Array.from({ length: n }, (_, i) =>
    doc(`Fonte ${i % 9}`, `${topics[i % topics.length]} variante${i} detalhe${i * 7}`, hoursAgoStart + (i % spread)));
}

test("foldWord remove acentos", () => {
  assert.equal(foldWord("polícia"), "policia");
  assert.ok(titleWords("Câmara aprova reforma tributária em 2026").has("camara"));
  assert.ok(!titleWords("Câmara aprova reforma 2026").has("2026"));
});

test("agrupa a mesma história de fontes diferentes e ignora fonte única", () => {
  const docs = [
    ...filler(300),
    doc("Fonte A", "CEO da Nvidia depõe no Senado sobre chips contrabandeados", 2),
    doc("Fonte B", "Jensen Huang diz ao Senado que chips da Nvidia podem ter sido contrabandeados", 3),
    doc("Fonte C", "Nvidia: Senado ouve CEO sobre contrabando de chips", 4),
    doc("Fonte D", "Receita federal mantém prazo único", 3),
    doc("Fonte D", "Receita federal mantém prazo único para declaração", 4),
  ];
  const r = computeTrending(docs, { now: NOW });
  assert.equal(r.stories.length, 1);
  assert.equal(r.stories[0].sourceCount, 3);
  assert.ok(r.stories[0].keywords.includes("nvidia"));
  assert.equal(r.stories[0].itemIds.length, 2);
});

test("não junta títulos que só compartilham uma palavra", () => {
  const docs = [
    ...filler(300),
    doc("Fonte A", "Debate sobre armas volta à Suprema Corte", 2),
    doc("Fonte B", "Fãs reacendem debate sobre Dragon Ball", 3),
  ];
  assert.equal(computeTrending(docs, { now: NOW }).stories.length, 0);
});

test("ignora títulos idênticos da mesma fonte e notícias fora da janela", () => {
  const docs = [
    ...filler(300),
    doc("Fonte A", "Apple lança novo iPhone dobrável no Brasil", 1),
    doc("Fonte A", "Apple lança novo iPhone dobrável no Brasil", 2),
    doc("Fonte B", "Apple lança iPhone dobrável com preço no Brasil", 40),
  ];
  const r = computeTrending(docs, { now: NOW });
  assert.equal(r.stories.length, 0);
});

test("histórias mais recentes e com mais fontes vêm primeiro", () => {
  const docs = [
    ...filler(300),
    ...["A", "B", "C", "D", "E"].map((s, i) => doc(`Fonte ${s}`, `Petrobras anuncia dividendos extraordinários acionistas ${s}`, 1 + i)),
    ...["F", "G"].map((s, i) => doc(`Fonte ${s}`, `Seleção convoca zagueiro machucado Copa ${s}`, 20 + i)),
  ];
  const r = computeTrending(docs, { now: NOW });
  assert.ok(r.stories.length >= 2);
  assert.ok(r.stories[0].keywords.includes("petrobras"));
});

test("termos em alta exigem volume e salto frente aos dias anteriores", () => {
  const prev = filler(400, 30);
  const burst = Array.from({ length: 8 }, (_, i) => doc(`Fonte ${i}`, `Eclipse solar total ${i} observatório`, 2 + i));
  const noisy = filler(80, 1, 20);
  const r = computeTrending([...prev, ...burst, ...noisy], { now: NOW });
  const terms = r.topics.map((t) => t.term);
  assert.ok(terms.includes("eclipse"), terms.join(","));
  assert.ok(!terms.includes("campeonato"));
});

test("entrada vazia ou inválida não quebra", () => {
  const r = computeTrending([{ id: 1, source: null, category: "x", title: "", ts: NaN }], { now: NOW });
  assert.deepEqual(r.stories, []);
  assert.deepEqual(r.topics, []);
});
