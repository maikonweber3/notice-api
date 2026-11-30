// Extrai palavras-chave de um título para buscar notícias relacionadas
// (sem dependências; usado por findRelatedArticles).
const STOPWORDS = new Set(`
a o as os um uma uns umas de do da dos das no na nos nas em por para pra pelo pela pelos pelas com sem sob sobre
entre ate até apos após ante e ou mas que se ser sao são foi era tem têm ter seu sua seus suas ele ela eles elas isso
isto esse essa este esta aquele aquela como mais menos muito muita muitos muitas ja já nao não sim quando onde qual
quais quem porque pois vai vão vem novo nova novos novas diz dizem segundo agora hoje ontem anos ano dia dias
the a an of to in on for with by at from as is are was were be been it its this that these those and or but not
new how why what who will can after over into about your you our their his her they we has have had more most
than out up all just now says said vs via get gets first best top
never going here there what when where which while still even ever back make makes made one two three
veja confira saiba entenda funciona funcionar fazer faz pode podem deve devem sera será está estão fica ficar
há tudo todo toda todos todas outro outra outros outras mesmo mesma quer querem diz após contra
`.split(/\s+/).filter(Boolean));

export function extractKeywords(text, max = 12) {
  if (!text) return [];
  const words = String(text)
    .toLowerCase()
    .replace(/[’'`´]s\b/g, " ")
    .split(/[^0-9a-zà-öø-ÿ]+/i)
    .filter((w) => w.length >= 3 && !/^\d{1,3}$/.test(w) && !STOPWORDS.has(w));
  const seen = new Set();
  const out = [];
  for (const w of words) {
    if (seen.has(w)) continue;
    seen.add(w);
    out.push(w);
    if (out.length >= max) break;
  }
  return out;
}
