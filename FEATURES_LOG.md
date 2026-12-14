# FEATURES_LOG — Notice (news.muttercorp.com.br)

## 2026-12-14 — Saúde das fontes (branch `feat/source-health-20261214`, API + frontend)
- **O que é:** página pública **`/fontes`** (https://news.muttercorp.com.br/fontes) que mostra cada uma das 96 fontes ativas e como foi a última coleta: **Funcionando**, **Sem novidades** (o feed responde, mas o item mais novo tem mais de 7 dias), **Feed vazio** (respondeu sem itens), **Com erro** (mensagem do erro, nº de falhas seguidas e último sucesso) e **Aguardando** (ainda não coletada desde o deploy). Cada fonte mostra a última coleta, os itens no feed (e quantos eram novos), a publicação mais recente e quantas notícias dela estão no Notice (24 h / 7 d). Filtros por situação e categoria (`?status=error&categoria=animes`). Link "Saúde das fontes" no rodapé e `/fontes` no sitemap.
- **API (repo notice-api, commit `1fcc509`):** migration `013_source_health.sql` (só **adiciona** colunas em `sources`: `last_checked_at`, `last_success_at`, `last_error`, `last_error_at`, `consecutive_failures`, `last_item_count`, `last_inserted_count`, `last_newest_item_at`, `last_duration_ms`). O `runIngestion` grava o resultado por fonte com `recordSourceCheck` (nunca lança; não derruba a coleta). Novo `GET /sources/health` (cache de 60 s; serve o último resultado se o banco falhar). Regras em `src/utils/sourceHealth.js`; testes em `test/sourceHealth.test.js` (`npm test`: 15 casos ok).
- **Frontend (repo noticia-api, commit `e0a10fd`):** `src/app/fontes/page.tsx`, `src/components/sources/statusMeta.ts`, `fetchSourceHealth` (nunca lança) e tipos em `src/lib/api/`, rodapé e sitemap.
- **Primeira coleta monitorada (10:30–10:31 America/Sao_Paulo):** 96 fontes verificadas — 83 funcionando, 8 sem novidades (ex.: Voxel, CriptoFacil, Otaku USA), 2 feeds vazios (Combo Infinito Animes e One Piece), 3 com erro (CoinDesk 429, The Guardian World 403, Hacker News timeout de 15 s).
- Backups (`/root/backups/notice-api/`): `env-20261214-140457.bak`, `frontend-env-local-20261214-140457.bak` (se existia), `notice_api-20261214-140457.dump`, `frontend-next-20261214-140457/` (build anterior), SHAs anteriores em `source-health-prev-20261214-140457.txt` (API `79e8b26` master, frontend `2426081` main).
- **Rollback:**
  - Código: `cd /apps/production/notice-api && git checkout master && pm2 restart notice-api notice-worker --update-env && cd frontend && git checkout main && rm -rf .next && cp -a /root/backups/notice-api/frontend-next-20261214-140457 .next && pm2 restart notice-frontend --update-env && pm2 save`.
  - Banco (opcional; as colunas novas não atrapalham o código antigo): `ALTER TABLE sources DROP COLUMN IF EXISTS last_checked_at, DROP COLUMN IF EXISTS last_success_at, DROP COLUMN IF EXISTS last_error, DROP COLUMN IF EXISTS last_error_at, DROP COLUMN IF EXISTS consecutive_failures, DROP COLUMN IF EXISTS last_item_count, DROP COLUMN IF EXISTS last_inserted_count, DROP COLUMN IF EXISTS last_newest_item_at, DROP COLUMN IF EXISTS last_duration_ms; DELETE FROM schema_migrations WHERE filename = '013_source_health.sql';`
- **Observação:** cada ciclo de coleta insere ~1.270 artigos e a limpeza (`maxPerCategory=200`) apaga ~1.270. Os mesmos itens dos feeds voltam com ID novo a cada 30 min — é a causa da "troca de IDs" citada nas entradas anteriores. Não mexido aqui.

## 2026-12-07 — Salvos / Ler depois (branch `feat/salvos-20261207`, só frontend)
- **O que é:** botão de marcador (🔖 "Salvar para ler depois") em todos os cards do feed e botão **Salvar/Salvo** na página da notícia. Página **`/salvos`** lista as notícias guardadas (imagem, fonte, data, "salvo há…"), com **Ler no Notice**, **Fonte original ↗**, **Remover** e **Limpar tudo** (com confirmação). Link "Salvos" com contador no cabeçalho (desktop) e na gaveta "Mais" do celular. Spoilers continuam borrados.
- **Sem conta e sem servidor:** fica só no navegador (`localStorage`, chave `notice-saved-v1`, até 200 itens), sincroniza entre abas. Guarda uma cópia resumida (título, URL, resumo, imagem, fonte, categoria, data) porque **a ingestão troca os IDs**: ao abrir `/salvos`, cada item é conferido na API (`GET /articles/:id`); se o ID sumiu (404), procura a mesma URL pela busca (`/articles?q=<título>`) e atualiza o ID; se não achar, mostra "Esta notícia saiu do Notice" e mantém só o link da fonte original. `/salvos` é `noindex` (não entra no sitemap).
- **Arquivos (repo noticia-api / frontend):** `src/lib/saved.ts`, `src/components/saved/{useSaved.ts,SaveButton.tsx,SavedNavLink.tsx,SavedList.tsx}`, `src/app/salvos/page.tsx`; alterados `ArticleCard.tsx`, `articles/[id]/page.tsx`, `layout/Header.tsx`, `layout/MobileNav.tsx`. Sem mudança na API e sem migration.
- **Teste:** Chrome headless (desktop 1280 e celular 390): salvar/remover no feed sem navegar, contador no cabeçalho, `/salvos` lista e confere IDs, item com ID inexistente cai em "fonte original", botão na página da notícia, link na gaveta do celular; sem erros de console além do 404 esperado da conferência.
- Backups (`/root/backups/notice-api/`): `env-20261207-140626.bak`, `frontend-env-local-20261207-140626.bak`, `notice_api-20261207-140626.dump`, `frontend-next-20261207-140626/` (build anterior), SHAs anteriores em `salvos-prev-20261207-140626.txt` (frontend `a253531`, detached; API `4a653aa` master — inalterada).
- **Rollback:** `cd /apps/production/notice-api/frontend && git checkout a253531 && rm -rf .next && cp -a /root/backups/notice-api/frontend-next-20261207-140626 .next && pm2 restart notice-frontend --update-env && pm2 save`. Nada a desfazer no banco (os salvos ficam no navegador de cada usuário; a chave órfã não causa problema).
- **Merge** (2026-12-07, 11:27 America/Sao_Paulo): `feat/salvos-20261207` (`e18aa28`, só FEATURES_LOG) integrada por fast-forward na `master`. Sem restart da API (código inalterado). A branch foi mantida no remoto.

## 2026-12-03 — Em alta agora (branch `feat/trending`)
- **O que é:** página `/em-alta` com as histórias que mais fontes estão cobrindo nas últimas 24 h (agrupadas por assunto, com a matéria principal e "Como outras fontes cobriram"), mais os "assuntos que subiram hoje" (termos cuja participação nas notícias subiu frente aos dias anteriores). Cada assunto leva à busca (`/categoria/tecnologia?q=termo`, noindex). Entrou no menu (desktop e celular), no rodapé e no sitemap; tem JSON-LD (CollectionPage/ItemList + breadcrumb) e ISR de 5 min.
- **API (repo notice-api):** `GET /articles/trending?hours=24&limit=12`. Agrupamento por palavras do título ponderadas por raridade (IDF), em memória sobre os últimos 7 dias (`src/utils/trending.js`, `getTrending` no repositório), cache de 5 min, **sem migration**. Só entram grupos com 2+ fontes diferentes; spoilers são ignorados. Não depende de IDs estáveis (a ingestão troca os IDs): o resultado é recalculado a cada 5 min e o cache serve o último resultado se o banco falhar. Testes: `npm test` (node:test, 7 casos).
- **Frontend (repo noticia-api):** `src/app/em-alta/page.tsx`, `src/components/trending/TrendingStories.tsx`, `fetchTrending` (nunca lança), `?q=` nas páginas de categoria (`FeedView initialQuery`).
- Backup antes do deploy: `/root/backups/notice-api/notice_api-20261203-144022.dump` e `frontend-next-20261203-144022/` (build anterior); SHAs anteriores em `trending-prev-20261203-144022.txt` (API `add366b`, frontend `5be0836`).
- **Rollback:** `cd /apps/production/notice-api && git checkout master && cd frontend && git checkout main && rm -rf .next && cp -a /root/backups/notice-api/frontend-next-20261203-144022 .next && pm2 restart notice-api notice-frontend --update-env && pm2 save`. Sem mudança de banco: nada a desfazer.
- **Atenção (deploy):** nunca commitar o symlink `node_modules`/`.env` de um worktree (o `.gitignore` com `node_modules/` não ignora symlink): o `git checkout` em produção apagou `node_modules` da API por ~6 min (restaurado com `npm ci`).

## 2026-12-02 — Busca melhor em título e resumo (branch `feat/better-search`)
- A busca deixa de usar só `title ILIKE` e passa a consultar **título + resumo**, ignorando acentos (`unaccent`), com stemming em português (`tsvector`) e tolerância a erro de digitação (`pg_trgm`, similaridade ≥ 0,6, mesma letra inicial e diferença de tamanho ≤ 2). Cada termo casa no limite de palavra (para `lula` não acertar `celular`). Tokens curtos como `gta` ou `f1` entram por contenção; stopwords (`de`, `para`, etc.) são ignorados. A cláusula por token usa os índices GIN (trigram e FTS).
- Ranking por relevância (peso maior no título) e recência (meia-vida de 14 dias). Com `searchScope=all`, a busca cobre todas as categorias; `boostCategory` só dá um bônus, não filtra. A API anterior (`category` + `q` sem `searchScope`) continua restrita à categoria.
- Migration `012_article_search.sql`: extensões `unaccent` e `pg_trgm`, função `immutable_unaccent`, colunas geradas `search_text` e `search_tsv`, índices GIN (trigram e FTS). `pg_trgm` já estava instalado.
- Arquivos: `src/utils/articleSearch.js`, `findArticles` em `src/repositories/articlesRepository.js`, query `q` / `searchScope` / `boostCategory` em `src/api/routes.js`.
- Frontend (repo noticia-api, mesma branch): placeholder “Buscar notícias…”, destaque do termo (`<mark class="search-hit">`), estado vazio amigável e busca em todas as categorias a partir da caixa do feed.
- Backup antes do deploy: `/root/backups/notice-api/notice_api-20261202-222518.dump` (18:25 America/Sao_Paulo). SHA anterior da API em produção (só imagens): `7547c81`; frontend: `cdf5483`.
- **Rollback**
  - Código: voltar a produção para `master` / `main` (ou o commit anterior ao deploy) e `pm2 restart notice-api notice-frontend --update-env && pm2 save`.
  - Banco (só se precisar desfazer a migration): no container `iputa-postgres`, `DROP INDEX IF EXISTS idx_articles_search_text_trgm, idx_articles_search_tsv; ALTER TABLE articles DROP COLUMN IF EXISTS search_text, DROP COLUMN IF EXISTS search_tsv; DROP FUNCTION IF EXISTS public.immutable_unaccent(text); DELETE FROM schema_migrations WHERE filename = '012_article_search.sql';` — não remover `pg_trgm` (já existia). `unaccent` pode ser removida se nada mais a usar. Restaurar o dump só em último caso.
- **Merge** (2026-12-02, America/Sao_Paulo): `deploy/notice` (imagens nos cards + busca melhor, já contendo `feat/card-images` e `feat/better-search`) integrada por fast-forward na `master` (`724907b`). As branches `feat/card-images`, `feat/better-search` e `deploy/notice` foram mantidas no remoto. A cópia de produção passou a apontar para a `master`.

## 2026-12-02 — Imagens nos cards (branch `feat/card-images`)
- API: nova coluna `articles.image_url` (migration `011_article_image.sql`). A ingestão captura a imagem de cada item RSS/Atom nesta ordem: `enclosure` (type image), `media:content` / `media:thumbnail` (prefere a maior), `itunes:image`, `<img>` no `description`/`content:encoded`. URLs relativas são resolvidas; ícones/pixels 1×1 e caminhos de tema (ex. toc-oferta) são descartados. ISO-8859-1 dos feeds continua decodificado pelo `fetchText`.
- Artigos já no banco: `scripts/backfill-article-images.js` reconsulta o feed da fonte e, se ainda faltar, busca `og:image`/`twitter:image` só do prefixo do HTML (timeout 7s, máx. 64 KiB, sem IPs privados). Não apaga artigos.
- Frontend (repo noticia-api, mesma branch): thumb no card da lista (16:9 no mobile, 4:3 à esquerda no desktop) e no "Leia também"; imagem na página da matéria; `og:image` e Twitter `summary_large_image` quando há figura e a notícia não é spoiler. Fallback visual no card se não houver imagem ou ela falhar (`<img loading="lazy">`, sem `next/image`, para não abrir o otimizador a dezenas de domínios de feed). Spoilers recebem blur. AdSense e o layout mobile das ofertas/banners não foram alterados.
- Backups: `/root/backups/notice-api/articles-before-image-YYYYMMDD-HHMMSS.dump` (tabela `articles` antes da migration).
- **Rollback**
  - Código: `cd /apps/production/notice-api && git checkout master && pm2 restart notice-api notice-worker --update-env && cd frontend && git checkout main && npm run build && pm2 restart notice-frontend --update-env && pm2 save` (use o SHA de `master`/`main` de antes do deploy desta branch; se o deploy foi em `deploy/notice`, volte a esse commit anterior).
  - Schema (opcional): `ALTER TABLE articles DROP COLUMN IF EXISTS image_url;` — só depois de reverter o código. Restaurar o dump da tabela se necessário.
- **Merge** (2026-12-02, America/Sao_Paulo): também entrou na `master` no fast-forward de `deploy/notice` (`724907b`). A branch `feat/card-images` foi mantida no remoto.

## 2026-12-02 — Charset dos feeds ISO-8859-1 / windows-1252 (branch `fix/feed-charset`)
- Causa: o `httpClient` (axios 1.16, `responseEncoding` utf-8) decodificava o corpo do feed como UTF-8 e ignorava o `Content-Type` e o prólogo XML. Bytes Latin-1 viravam U+FFFD no banco (ex.: "bilhões" → "bilh�es", "eleição" → "elei��o") e o texto original se perdia.
- Fontes afetadas: Folha Mercado (`feeds.folha.uol.com.br/.../rss091.xml`, `Content-Type: text/xml` + `encoding="ISO-8859-1"`), Folha Poder, Folha Mundo, e UOL Cinema (`rss.uol.com.br/feed/cinema.xml`, `Content-Type: text/xml;charset=ISO-8859-1`, sem prólogo). Nenhum outro feed no banco tinha U+FFFD.
- Correção: `fetchText` baixa bytes (`responseType: arraybuffer`) e `decodeRemoteText` usa o charset do header, do `<?xml encoding=...?>` ou do meta HTML; ISO-8859-1 é tratado como windows-1252; se o UTF-8 for inválido, fallback windows-1252. Vale para RSS e para o scraper HTML.
- Reparo dos 150 artigos já gravados (86 Folha Mercado, 13 Folha Mundo, 8 Folha Poder, 43 UOL Cinema): 150 recuperados (116 pelo feed atual, 34 pela página de origem, inclusive redirects C-Level da Folha). 0 restantes com U+FFFD. Artigos não foram apagados.
- Teste ao vivo: os 4 feeds voltam títulos acentuados, sem U+FFFD (Folha Mercado 100 itens, Poder 100, Mundo 100, UOL Cinema 15).
- Sem Redis de artigos; listagens/matérias usam `cache: "no-store"`. A lista "Leia também" tem `revalidate: 300` e se atualiza sozinha.
- Backups (2026-12-02 17:36 America/Sao_Paulo): `/root/backups/notice-api/fffd-articles-20261202-213635.csv` e `.json` (150 linhas, estado antes do reparo), relatórios `fffd-repair-report-20261202-213635.json` e `...-213937.json`.
- **Rollback**
  - Código: `cd /apps/production/notice-api && git checkout 8ec217b && pm2 restart notice-api notice-worker --update-env && pm2 save`
  - Dados (restaura título/resumo das linhas afetadas): no container `iputa-postgres`, reimportar `/root/backups/notice-api/fffd-articles-20261202-213635.csv` sobre essas linhas (não usa-lo como dump completo do banco).
- **Merge** (2026-12-02, America/Sao_Paulo): `fix/feed-charset` integrada por fast-forward na `master` (`4fe6584`). A branch `fix/feed-charset` foi mantida no remoto. A cópia de produção passou a apontar para a `master` no mesmo commit (sem rebuild nem restart: árvore idêntica à que já rodava).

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

