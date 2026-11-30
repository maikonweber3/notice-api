# FEATURES_LOG — Notice (news.muttercorp.com.br)


## 2026-11-30 — Notícias relacionadas / "Leia também" (branch `feature/related-news`, API `741c1af`, frontend `cfb7f58`)
- API: `GET /articles/:id/related?limit=6` (máx. 20) — retorna `{ articleId, keywords, items[] }`, cada item com `relatedBy: "topic" | "category"`.
  - Ranking por palavras do título ponderadas por raridade (IDF) sobre um índice em memória das notícias dos últimos 30 dias (recarregado a cada 5 min, ~10 ms por requisição). Exige 2+ palavras em comum com peso suficiente ou 1 palavra rara (nome próprio). Mesma categoria tem bônus; títulos idênticos (mesma notícia em outra categoria) são descartados.
  - Se houver poucos matches, completa com as mais recentes da mesma categoria. 404 para id inexistente. `Cache-Control: public, max-age=300`.
  - Arquivos: `src/utils/relatedKeywords.js` (stopwords PT/EN), `findRelatedArticles` em `src/repositories/articlesRepository.js`, rota em `src/api/routes.js`. Sem migration.
- Frontend (repo noticia-api, mesma branch): bloco **"Leia também"** na página da notícia (`/articles/<id>`) com até 6 cards (categoria, fonte, data); spoilers continuam ocultos. Falha na API de relacionadas não quebra a página.
- Também nesta branch: commit "Snapshot produção 2026-11-27" com a decodificação de entidades HTML que estava em produção sem commit.
- Backups (2026-11-30 09:57 America/Sao_Paulo): `/root/backups/notice-api/env-20261130-125727.bak`, `frontend-env-20261130-125727.bak`, `notice_api-20261130-125727.dump`, `frontend-next-20261130-125727/` (build anterior), `api-src-20261130-125727.tgz`, `frontend-src-20261130-125727.tgz`, `api-prev-commit-20261130-125727.txt` (8a7122f + alterações não commitadas), `frontend-prev-commit-20261130-125727.txt` (7e9ea86 + alterações não commitadas).
- **Rollback** (volta ao estado de produção anterior, mantendo a correção de entidades de 27/11):
  - API: `cd /apps/production/notice-api && git checkout 9f2b3c2 && pm2 restart notice-api --update-env && pm2 save`
  - Frontend (rápido, sem rebuild): `cd /apps/production/notice-api/frontend && git checkout b9cc426 && rm -rf .next && cp -a /root/backups/notice-api/frontend-next-20261130-125727 .next && pm2 restart notice-frontend --update-env && pm2 save`
- **Merge** (2026-11-30, America/Sao_Paulo): `feature/related-news` integrada por fast-forward na `master` da API (`4a42dee`) e na `main` do frontend (`6d3cf97`). O commit de AdSense `7e9ea86` já estava na `main` remota do GitHub e permanece no histórico. A branch `feature/related-news` foi mantida no remoto. As cópias de produção passaram a apontar para a branch principal no mesmo commit (sem rebuild nem restart: árvore idêntica à que já rodava).

## 2026-11-27 — Decodificação de entidades HTML em títulos e resumos

- Títulos/resumos de RSS (ex.: MyAnimeList) chegavam com entidades cruas. `toPlainText` só decodificava quando havia tags HTML, então texto puro ficava ilegível no site.
- `src/utils/plainText.js` agora decodifica entidades nomeadas, decimais e hexadecimais em até 5 passadas, remove tags e normaliza espaços; usado na ingestão (título + hash), no scraper RSS e na resposta da API.
- Script `scripts/sanitize-html-entities.js` higienizou os registros já gravados e atualizou o `content_hash`.
- Backup: /root/backups/notice-api/html-entities-20261127-082359/ (arquivos, dump do banco, .next anterior).
- Frontend (news.muttercorp.com.br): `src/lib/htmlText.ts` + `normalizeArticle` na camada de API, para não voltar a vazar na UI/feeds.

Log completo também em frontend/FEATURES_LOG.md.

## 2026-11-24 — Categoria Animes + One Piece / spoilers (branch `feature/animes`)
- 21 feeds RSS novos na categoria `animes` (PT-BR e EN), com cobertura forte de One Piece (inclusive spoilers de capítulo).
- API: `GET /articles` aceita `topic=one-piece` (ou `onePiece=true`) e `spoiler=true`. Cada item ganha `isOnePiece` e `isSpoiler` (calculados na leitura, sem migration).
- Ingestão evita duplicar a mesma URL na mesma categoria (feeds geral + tag).
- Fontes que falharam no teste (Reddit, Crunchyroll News, Omelete, Sportskeeda, WorstGen, Nitter/RSShub, Fandom) não foram adicionadas.
- Backups (2026-11-24 16:24 America/Sao_Paulo): `/root/backups/notice-api/env-20261124-202438.bak`, `frontend-env-20261124-202438.bak`, `notice_api-20261124-202438.dump`, `frontend-next-20261124-202438/`, `frontend-src-20261124-202438.tgz`, `api-prev-commit-20261124-202438.txt` (eb64f7f), `frontend-prev-commit-20261124-202438.txt` (64060c4).
- **Rollback**: restaurar o dump se necessário; no frontend, `cd /apps/production/notice-api/frontend && git checkout main && rm -rf .next && cp -a /root/backups/notice-api/frontend-next-20261124-202438 .next && pm2 restart notice-frontend --update-env && pm2 save`. Na API, `cd /apps/production/notice-api && git checkout master && pm2 restart notice-api notice-worker --update-env && pm2 save`.


## 2026-11-23 — Feeds RSS / JSON Feed (branch `feature/rss-feeds`, repo noticia-api, commit `65de2ee`)
- **Feed geral**: `/feed.xml` (RSS 2.0) e `/feed.json` (JSON Feed 1.1) — 50 notícias mais recentes de todas as categorias.
- **Por categoria** (14): `/categoria/<slug>/feed.xml` e `/categoria/<slug>/feed.json` (slug inválido → 404).
- **CVEs**: `/vulnerabilidades/feed.xml` com filtros `?severity=CRITICAL,HIGH` e `?kev=1` (exploradas ativamente, CISA KEV), título com severidade/CVSS/KEV.
- Itens apontam para a página da notícia no Notice e trazem a fonte original (`<source>`, `dc:creator`, `external_url`). XML escapado e sem caracteres de controle; `Cache-Control: s-maxage=600`; 503 com `Retry-After` se a API cair.
- Página **`/feeds`** (lista todos os feeds com botões RSS / JSON / Copiar link), link "Feeds RSS / JSON" no rodapé, `/feeds` no sitemap.
- **Autodescoberta**: `<link rel="alternate" type="application/rss+xml|application/feed+json">` nas páginas de categoria, raiz e `/vulnerabilidades` (Feedly/Inoreader detectam colando a URL do site).
- Só frontend (Next route handlers usando a API pública existente); sem mudança de schema/API.
- Backups: `/root/backups/notice-api/env-20261123-140032.bak`, `frontend-env-20261123-140032.bak`, `notice_api-20261123-140032.dump`, `frontend-next-20261123-140032/` (build anterior), `frontend-src-next-20261123-140032.tgz`, `frontend-prev-commit-20261123-140032.txt` (7b62e85).
- **Rollback**: `cd /apps/production/notice-api/frontend && git checkout main && npm run build && pm2 restart notice-frontend --update-env && pm2 save` (rápido, sem rebuild: `rm -rf .next && cp -a /root/backups/notice-api/frontend-next-20261123-140032 .next && git checkout main && pm2 restart notice-frontend`).

