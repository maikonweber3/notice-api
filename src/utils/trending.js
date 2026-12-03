// Notícias em alta: agrupa notícias de várias fontes sobre o mesmo assunto
// (palavras do título ponderadas por raridade/IDF) e calcula os termos que
// mais subiram nas últimas horas. Função pura, sem banco e sem dependências —
// o repositório só carrega os títulos recentes e cacheia o resultado.
//
// Importante: os IDs das notícias mudam a cada ingestão/limpeza, então o
// resultado é sempre derivado das linhas atuais e nunca é guardado por ID.
import { extractKeywords } from "./relatedKeywords.js";

const HOUR = 3600 * 1000;

export function foldWord(word) {
  return word.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}

// Palavras de título genéricas demais para definir um assunto (além das stopwords
// de relatedKeywords): dias, meses e verbos/adjetivos de manchete.
const EXTRA_STOP = new Set(`
segunda terca quarta quinta sexta sabado domingo feira janeiro fevereiro marco abril maio junho julho agosto
setembro outubro novembro dezembro neste nesta nestes nestas esta semana mes fim final ultimo ultima
ganha revela chega estreia anuncia confirma libera lanca lancamento apos durante entre veja video videos
saiba entenda aponta mostra diz afirma pode devem deve tem fica segue vira volta vence perde cai sobe
primeiro primeira segundo segunda grande maior melhor pior bom boa mil milhoes bilhoes
brasil brasileiro brasileira brasileiros mundo aos anos morre morreu recebe publica duas dois tres
aprova tecnologia producao voce grupo before after year years time says first last week today crescem avanco ameaca venda jogos novo nova
`.split(/\s+/).filter(Boolean));

export function titleWords(title, max = 40) {
  const set = new Set();
  for (const w of extractKeywords(title, max)) {
    const f = foldWord(w);
    if (f.length < 3 || EXTRA_STOP.has(f) || /^\d+$/.test(f)) continue;
    set.add(f);
  }
  return set;
}

/**
 * @param {Array<{id:number, source:string|null, category:string, title:string, ts:number, hasImage?:boolean}>} docs
 *   notícias dos últimos dias (a janela de análise é `windowHours`; o resto serve de base de comparação)
 */
export function computeTrending(docs, opts = {}) {
  const now = opts.now ?? Date.now();
  const windowHours = opts.windowHours ?? 24;
  const maxStories = opts.maxStories ?? 12;
  const maxTopics = opts.maxTopics ?? 16;
  const windowStart = now - windowHours * HOUR;

  const prepared = [];
  const df = new Map();
  for (const d of docs) {
    if (!d.title || !Number.isFinite(d.ts) || d.ts > now + HOUR) continue;
    const words = titleWords(d.title);
    if (words.size === 0) continue;
    prepared.push({ ...d, words, source: d.source || "?" });
    for (const w of words) df.set(w, (df.get(w) || 0) + 1);
  }
  const n = Math.max(prepared.length, 1);
  const idf = (w) => Math.log(1 + n / (df.get(w) || 1));
  const minScore = Math.log(1 + n / 8) * 1.1;

  // Remove títulos idênticos (a mesma fonte repete notícia em categorias distintas)
  const recent = [];
  const seenTitle = new Set();
  for (const d of prepared.filter((x) => x.ts >= windowStart).sort((a, b) => b.ts - a.ts)) {
    const key = `${d.source}|${d.title.toLowerCase().trim()}`;
    if (seenTitle.has(key)) continue;
    seenTitle.add(key);
    recent.push(d);
  }

  // Agrupamento guloso: cada notícia entra no grupo mais parecido (comparando com
  // as palavras que 2+ membros compartilham ou com as do primeiro título).
  const clusters = [];
  for (const d of recent) {
    let best = null;
    let bestScore = 0;
    for (const c of clusters) {
      let hits = 0;
      let score = 0;
      for (const w of d.words) {
        if (!c.core.has(w)) continue;
        hits += 1;
        score += idf(w);
      }
      const ok = hits >= 2 && score >= minScore;
      if (ok && score > bestScore) {
        best = c;
        bestScore = score;
      }
    }
    if (best) {
      best.members.push(d);
      // o "núcleo" só ganha palavras confirmadas por 2+ títulos (evita deriva do grupo)
      for (const w of d.words) {
        if (best.words.has(w)) best.core.add(w);
        best.words.add(w);
      }
    } else {
      clusters.push({ words: new Set(d.words), core: new Set(d.words), members: [d] });
    }
  }

  const stories = [];
  for (const c of clusters) {
    if (c.members.length < 2) continue;
    // Mantém só os títulos que compartilham 2+ palavras relevantes com o assunto do
    // grupo (palavras presentes em 2+ títulos); descarta "caronas" de uma palavra só.
    const wc = new Map();
    for (const m of c.members) for (const w of m.words) wc.set(w, (wc.get(w) || 0) + 1);
    const shared = new Set([...wc.entries()].filter(([, k]) => k >= 2).map(([w]) => w));
    c.members = c.members.filter((m) => {
      let hits = 0;
      let score = 0;
      for (const w of m.words) if (shared.has(w)) { hits += 1; score += idf(w); }
      return hits >= 2 && score >= minScore;
    });
    const sources = new Set(c.members.map((m) => m.source));
    if (sources.size < 2) continue;
    const newest = Math.max(...c.members.map((m) => m.ts));
    const ageH = Math.max((now - newest) / HOUR, 0);
    const freshness = Math.pow(0.5, ageH / 12);
    const score = (sources.size * 3 + c.members.length * 0.5) * (0.4 + 0.6 * freshness);
    // palavras mais comuns entre os membros = "assunto" do grupo
    const counts = new Map();
    for (const m of c.members) for (const w of m.words) counts.set(w, (counts.get(w) || 0) + 1);
    const common = [...counts.entries()]
      .filter(([, k]) => k >= Math.min(2, c.members.length))
      .sort((a, b) => b[1] * idf(b[0]) - a[1] * idf(a[0]))
      .slice(0, 4)
      .map(([w]) => w);
    // matéria principal: uma por fonte, com imagem primeiro e depois a mais nova
    const bySource = new Map();
    for (const m of c.members.sort((a, b) => b.ts - a.ts)) {
      const cur = bySource.get(m.source);
      if (!cur || (!cur.hasImage && m.hasImage)) bySource.set(m.source, m);
    }
    const perSource = [...bySource.values()].sort(
      (a, b) => Number(!!b.hasImage) - Number(!!a.hasImage) || b.ts - a.ts,
    );
    const lead = perSource[0];
    const catCounts = new Map();
    for (const m of c.members) catCounts.set(m.category, (catCounts.get(m.category) || 0) + 1);
    const category = [...catCounts.entries()].sort((a, b) => b[1] - a[1])[0][0];
    stories.push({
      score,
      sourceCount: sources.size,
      articleCount: c.members.length,
      newestAt: newest,
      category,
      keywords: common,
      leadId: lead.id,
      itemIds: perSource.filter((m) => m.id !== lead.id).slice(0, 4).map((m) => m.id),
    });
  }
  stories.sort((a, b) => b.score - a.score || b.newestAt - a.newestAt);

  // Termos em alta: participação do termo nas últimas 24h contra os dias anteriores
  const recentCount = new Map();
  const recentSources = new Map();
  const prevCount = new Map();
  let prevTotal = 0;
  for (const d of recent) {
    for (const w of d.words) {
      recentCount.set(w, (recentCount.get(w) || 0) + 1);
      let set = recentSources.get(w);
      if (!set) recentSources.set(w, (set = new Set()));
      set.add(d.source);
    }
  }
  for (const d of prepared) {
    if (d.ts >= windowStart) continue;
    prevTotal += 1;
    for (const w of d.words) prevCount.set(w, (prevCount.get(w) || 0) + 1);
  }
  const topics = [];
  if (prevTotal >= 200 && recent.length >= 50) {
    for (const [w, c] of recentCount) {
      const src = recentSources.get(w).size;
      if (c < 5 || src < 3 || w.length < 4) continue;
      const shareNow = c / recent.length;
      const sharePrev = ((prevCount.get(w) || 0) + 1) / (prevTotal + 1);
      const lift = shareNow / sharePrev;
      if (lift < 2.5) continue;
      topics.push({
        term: w,
        count: c,
        sourceCount: src,
        lift: Math.round(lift * 10) / 10,
        score: c * Math.log(1 + lift) * Math.log(1 + src),
      });
    }
    topics.sort((x, y) => y.score - x.score);
  }

  return {
    windowHours,
    analyzed: recent.length,
    stories: stories.slice(0, maxStories),
    topics: topics.slice(0, maxTopics).map(({ score, ...t }) => t),
  };
}
