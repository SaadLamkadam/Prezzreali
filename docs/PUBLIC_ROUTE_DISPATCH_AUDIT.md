# Public Route Dispatch Leak Audit

- **Date:** 2026-05-09
- **Scope:** Every Express route mounted by `backend/src/server.js` and every dispatch site reachable from a public (unauthenticated) HTTP path.
- **Method:** Static source inspection only. No servers started, no tests run, no live HTTP issued. Files read with `Read`/`Grep`/`Bash(rg)`.
- **Question being answered:** With v1 worker flags off (`SCRAPER_ENABLED=false` and/or `CATALOG_CRAWLER_ENABLED=false` and/or `REFRESH_WORKER_ENABLED=false`), can any public route still cause Amazon scraping, hydration dispatch, or background work enqueue without a lifecycle gate? This is the precondition for safely shipping the stale-data UI labelling change (Action 2).

---

## 1. Files inspected

- `backend/src/server.js` (route mount table)
- `backend/src/config/workerLifecycle.js`
- `backend/src/routes/search.js`
- `backend/src/routes/products.js`
- `backend/src/routes/quotes.js`
- `backend/src/routes/scraper.js` (mounted at `/api/discover`)
- `backend/src/routes/adminCatalog.js`
- `backend/src/routes/affiliate.js`
- `backend/src/routes/alerts.js`
- `backend/src/routes/analytics.js`
- `backend/src/routes/auth.js`
- `backend/src/routes/contact.js`
- `backend/src/routes/dataQualityPublic.js`
- `backend/src/routes/destinations.js`
- `backend/src/routes/donate.js`
- `backend/src/routes/health.js`
- `backend/src/routes/seoLandingPages.js`
- `backend/src/routes/sitemap.js`
- `backend/src/routes/stats.js`
- `backend/src/routes/telemetry.js`
- `backend/src/services/refreshQueue.js` (to confirm `enqueue` semantics)
- `backend/src/services/amazonSearch.js` (to confirm `searchAllMarketplaces` is a live scraper)
- `backend/src/services/dealDiscovery.js` (call graph confirmation)
- `backend/src/engines/truth-first-engine.js` (`/api/discover/*` engine)

---

## 2. Lifecycle gate summary

`backend/src/config/workerLifecycle.js` is the single source of truth. The relevant lines:

```js
// backend/src/config/workerLifecycle.js:15-37
export function getWorkerLifecycleConfig(env = process.env) {
  const scraperEnabled = readScraperEnabled(env);
  const refreshWorkerEnabled  = readBoolean(env, 'REFRESH_WORKER_ENABLED')        === true;
  const catalogCrawlerEnabled = readBoolean(env, 'CATALOG_CRAWLER_ENABLED')       === true;
  const priceAlertsEnabled    = readBoolean(env, 'PRICE_ALERTS_ENABLED')          === true;
  const searchRefreshEnabled  = readBoolean(env, 'SEARCH_REFRESH_WORKER_ENABLED') === true;
  ...
  // Single source-of-truth for any background-dispatch path reachable from
  // a public route ... When this is false, public routes must serve
  // cached/DB data and must never call into Amazon scrapers.
  const backgroundDispatchEnabled = scraperEnabled && catalogCrawlerEnabled;
  ...
}
```

Key contract: any public-route dispatch into the scraper/hydrator/PA-API path must be gated by either `scraperEnabled` or `backgroundDispatchEnabled`. `enqueue()` writes to the `refresh_jobs` Mongo collection only — it does not itself dispatch egress, but unbounded enqueue from public routes is still a defect because (a) when workers turn back on, queue replay slams Amazon with a backlog of user-driven enqueues, and (b) it gives a fake-green "Verifying…" UX with no consumer.

`enqueue` semantics (from `backend/src/services/refreshQueue.js:73-130`): pure DB upsert into `refresh_jobs`. No HTTP egress. Worker drains the queue.

`searchAllMarketplaces`, `TruthFirstEngine.discover()`, and `TruthFirstEngine.resolve()` all perform live Amazon HTTP scrapes via `got-scraping` (`backend/src/services/amazonSearch.js:57,202-204` and `backend/src/engines/truth-first-engine.js:89-93,406-411`). These are real egress.

Existing precedent (the leak fixed in commit `01dc4cf`): `GET /api/products?deals=true` is now correctly gated at `backend/src/routes/products.js:216-226` behind `lifecycle.backgroundDispatchEnabled`. Other call sites are evaluated against this same standard below.

---

## 3. Call-site table

| File | Function / route | Call site | Dispatch type | Current gate | Risk | Verdict | Required fix |
|---|---|---|---|---|---|---|---|
| `backend/src/routes/products.js` | `GET /api/products` (deals path) | `products.js:218` | live scraper via `discoverHomepageDeals` | `lifecycle.backgroundDispatchEnabled` (`products.js:217`) | OK | gated | none — this is the prior fix |
| `backend/src/routes/products.js` | `POST /api/products` (ingest) | `products.js:394` | `enqueue` (offer hydrate) | `lifecycle.refreshWorkerEnabled && lifecycle.scraperEnabled` (`products.js:390`) | OK | gated | none |
| `backend/src/routes/products.js` | `POST /api/products/:asin/rehydrate` | `products.js:471` | `enqueue` (hydrate) | `lifecycle.refreshWorkerEnabled && lifecycle.scraperEnabled` short-circuits to 503 (`products.js:445-450`) | OK | gated | none |
| `backend/src/routes/products.js` | `GET /api/products/:asin` | `products.js:420` | DB read only | n/a | OK | safe | none |
| `backend/src/routes/search.js` | `GET /api/search` (cache miss live scrape) | `search.js:1278` | **live `searchAllMarketplaces`** | **NONE** | **P1** | **PUBLIC SCRAPER LEAK** | gate behind `lifecycle.scraperEnabled`; serve stale-cache or empty otherwise |
| `backend/src/routes/search.js` | `GET /api/search` (live-path enqueue) | `search.js:1319` (`enqueuePendingHydration`) | `enqueue` (hydrate) | NONE | P2 | unbounded enqueue when worker off | gate enqueue behind `lifecycle.refreshWorkerEnabled && lifecycle.scraperEnabled`, mirroring `products.js:390` |
| `backend/src/routes/search.js` | `GET /api/search/expand` (lazy rabbit-hole) | `search.js:1446` | **live `searchAllMarketplaces`** | **NONE** | **P1** | **PUBLIC SCRAPER LEAK** | same gate as `/api/search` |
| `backend/src/routes/search.js` | `GET /api/search/expand` (lazy enqueue) | `search.js:1463` | `enqueue` (hydrate) | NONE | P2 | unbounded enqueue | same gate |
| `backend/src/routes/search.js` | `GET /api/search/expand` (catalog-tail rabbit-hole) | `search.js:1540` | **live `searchAllMarketplaces`** | NONE | **P1** | **PUBLIC SCRAPER LEAK** | same gate |
| `backend/src/routes/search.js` | `GET /api/search/expand` (catalog-tail enqueue) | `search.js:1554` | `enqueue` (hydrate) | NONE | P2 | unbounded enqueue | same gate |
| `backend/src/routes/search.js` | `GET /api/search/status` | `search.js:1107-1118` | DB read only | n/a | OK | safe | none |
| `backend/src/routes/search.js` | `GET /api/search/stream` (SSE) | `search.js:1120-1173` | DB read only (polling snapshots) | n/a | OK | safe | none |
| `backend/src/routes/search.js` | `refreshSearchCacheFor` (line 1615, exported) | `search.js:1634` | live `searchAllMarketplaces` | callers only — `searchRefreshWorker` | OK | not reachable from public route | none |
| `backend/src/routes/quotes.js` | `GET /api/quotes` | `quotes.js:46-47` | `enqueue` (quote + offer) | **NONE** | **P1** | **public unbounded enqueue** | gate behind `lifecycle.refreshWorkerEnabled && lifecycle.scraperEnabled`, return read-only payload otherwise |
| `backend/src/routes/scraper.js` | `POST /api/discover/search` | `scraper.js:73` | **live `TruthFirstEngine.discover` (Amazon search HTML)** | **NONE** | **P1** | **PUBLIC SCRAPER LEAK** | gate behind `lifecycle.scraperEnabled`; or remove route entirely if unused by frontend |
| `backend/src/routes/scraper.js` | `POST /api/discover/resolve` | `scraper.js:155-157` | **live `TruthFirstEngine.resolve`/`resolveCandidates` (product pages + Malta deliverability check)** | **NONE** | **P1** | **PUBLIC SCRAPER LEAK** | same |
| `backend/src/routes/scraper.js` | `GET /api/discover/product/:asin` | `scraper.js:198-200` | `resolution_cache` DB read only | n/a | OK | safe | none |
| `backend/src/routes/scraper.js` | `GET /api/discover/stats` | `scraper.js:241-` | DB aggregate read | n/a | OK | safe | none |
| `backend/src/routes/scraper.js` | `GET /api/discover/health` | `scraper.js:334` | DB metadata only | n/a | OK | safe | none |
| `backend/src/routes/scraper.js` | `POST /api/discover/clear-cache` | `scraper.js:375-381` | DB write (deleteMany) | **comment claims "ADMIN ONLY in production" but no `requireAdmin`** | **P1** | **public destructive write** | add `requireAdmin` |
| `backend/src/routes/adminCatalog.js` | `POST /api/admin/catalog/trigger` | `adminCatalog.js:20,27` | live `buildCatalog` (catalog crawler) | `requireAdmin` | OPERATOR_ONLY | safe | (defense in depth: also gate behind `lifecycle.catalogCrawlerEnabled`) |
| `backend/src/routes/adminCatalog.js` | `POST /api/admin/catalog/seed` | `adminCatalog.js:69` | `enqueue` (hydrate) | `requireAdmin` | OPERATOR_ONLY | safe | (defense in depth: also gate behind `lifecycle.refreshWorkerEnabled`) |
| `backend/src/routes/adminCatalog.js` | `GET /api/admin/catalog/status` | `adminCatalog.js:79-89` | DB read only | `requireAdmin` | OK | safe | none |
| `backend/src/routes/affiliate.js` | `POST /api/affiliate/configs/invalidate` | `affiliate.js:216-231` | DB delete (scraper_cache) | `requireAdmin` | OPERATOR_ONLY | safe | none |
| `backend/src/routes/alerts.js` | (price alerts CRUD) | — | DB only | n/a | OK | safe | none |
| `backend/src/routes/analytics.js` | telemetry | — | DB only | n/a | OK | safe | none |
| `backend/src/routes/destinations.js` | destination profiles | — | DB only | n/a | OK | safe | none |
| `backend/src/routes/dataQualityPublic.js` | data-quality summary | — | DB read only (mentions of `enqueue` in code are reading `cron_runs.enqueued` field, not invoking `enqueue`) | n/a | OK | safe | none |
| `backend/src/routes/seoLandingPages.js` | `/seo/*` | — | DB read only | n/a | OK | safe | none |
| `backend/src/routes/sitemap.js` | `/sitemap.xml` | — | DB read only | n/a | OK | safe | none |
| `backend/src/routes/stats.js` | `/api/stats` | — | DB read only | n/a | OK | safe | none |
| `backend/src/routes/auth.js` | login/refresh | — | DB only | n/a | OK | safe | none |
| `backend/src/routes/contact.js`, `donate.js` | static / contact form | — | no dispatch | n/a | OK | safe | none |
| `backend/src/routes/health.js` | `/health` | — | reads `getWorkerLifecycleConfig()` | n/a | OK | safe | none |
| `backend/src/routes/telemetry.js` | `/api/admin/telemetry` | — | DB only | mounted under admin namespace | OK | safe | none |

---

## 4. P1 / P0 findings

No P0 (no public route writes untrusted price data into the canonical `products` collection in a way that could deceive users — the search live-scrape path persists shells but the trust state is preserved via `needsHydration: true`).

Five P1 findings:

### P1-A — `GET /api/search` triggers live Amazon scrape on cache miss with no lifecycle gate

```js
// backend/src/routes/search.js:1272-1289
// 3. Live scrape
let scrapedProducts = [];
let scrapeMarketplaces = req.query.marketplace ? marketplaceV.marketplaces : ['DE', 'IT'];
try {
  const result = await searchAllMarketplaces(q, { marketplaces: scrapeMarketplaces });
  ...
}
```

A user typing any uncached query forces 2–4 live Amazon search-page fetches, regardless of `SCRAPER_ENABLED`. Workers being disabled does not stop this — the call is made directly from the request handler. This is a worse instance of the same class as the `deals=true` leak that was previously closed.

### P1-B — `GET /api/search/expand` performs lazy live scrape with no lifecycle gate (two call sites)

```js
// backend/src/routes/search.js:1443-1449
if (offset >= products.length && scrapedPages < MAX_AMAZON_SCRAPE_PAGES) {
  try {
    const nextPage = scrapedPages + 1;
    const { cards, failedMarketplaces = [] } = await searchAllMarketplaces(q, {
      page: nextPage,
      marketplaces: marketplaceV.marketplaces,
    });
```

```js
// backend/src/routes/search.js:1540-1543
const { cards, failedMarketplaces = [] } = await searchAllMarketplaces(q, {
  page: inferredPage,
  marketplaces: marketplaceV.marketplaces,
});
```

Same class as P1-A. "Load more" on any popular query triggers fresh Amazon page-N scrapes per click.

### P1-C — `GET /api/quotes` enqueues quote + offer hydration with no lifecycle gate

```js
// backend/src/routes/quotes.js:43-49
for (const mp of marketplaces) {
  const q = byMarketplace[mp];
  if (!q || !isQuoteFresh(q)) {
    await enqueue({ type: 'quote',  asin, marketplace: mp, priority: PRIORITY.HIGH });
    await enqueue({ type: 'offer',  asin, marketplace: mp, priority: PRIORITY.HIGH });
  }
}
```

Public route. No auth, no lifecycle check. With workers off, this floods the `refresh_jobs` collection with HIGH-priority orphan jobs. When workers later flip on, queue replay will fan out to the scraper. Compare to the gated version in `backend/src/routes/products.js:390`.

### P1-D — `POST /api/discover/search` is a public Amazon scraper endpoint

```js
// backend/src/routes/scraper.js:52-75
router.post('/search', async (req, res) => {
  ...
  const engine = getTruthFirstEngine();
  const result = await engine.discover(query, marketplaces);  // live HTTP scrape
  res.status(200).json(result);
});
```

`TruthFirstEngine.discover` issues `gotScraping` requests against Amazon search per-marketplace (`backend/src/engines/truth-first-engine.js:89-93`). No auth, no lifecycle gate, no rate limiter beyond the global one. This is the most dangerous of the five — anyone with the URL can drive an arbitrary Amazon search workload.

### P1-E — `POST /api/discover/resolve` is a public Amazon product-page scraper

```js
// backend/src/routes/scraper.js:154-157
const engine = getTruthFirstEngine();
const result = hasCandidatePairs
  ? await engine.resolveCandidates(candidates)
  : await engine.resolve(asins, marketplaces);
```

`resolve` calls `_resolveProduct` → `this.resolver.fetchProduct(asin, marketplace)` plus a Malta-deliverability check (`backend/src/engines/truth-first-engine.js:406-418`). Public, unauthenticated, unbatched.

### P1-F — `POST /api/discover/clear-cache` is destructive and lacks `requireAdmin`

```js
// backend/src/routes/scraper.js:370-381
/**
 * POST /api/discover/clear-cache
 * Clear discovery and resolution caches
 * ADMIN ONLY in production
 */
router.post('/clear-cache', async (req, res) => {
  ...
  const discoveryResult  = await db.collection('discovery_cache').deleteMany({});
  const resolutionResult = await db.collection('resolution_cache').deleteMany({});
```

The comment asserts admin-only; the code does not enforce it. Not a scrape leak, but a public destructive endpoint. Including it because it's adjacent and was found during the same sweep.

### P2 — opportunistic enqueues alongside live-scrape paths

`backend/src/routes/search.js:1319,1463,1554` call `enqueuePendingHydration(...)` from public handlers without gating. Lower severity than the live scrapes themselves because `enqueue` is DB-only, but they will produce orphan HIGH-priority jobs while workers are off. Fix in the same patch as P1-A/P1-B.

---

## 5. Recommended minimal fixes

All fixes are local to existing handlers — no architecture change.

1. **Wrap each `searchAllMarketplaces` call in `routes/search.js`** with `if (lifecycle.scraperEnabled)`. When the gate is closed, do not call the scraper; serve from `search_cache` (including stale envelope, see existing fallback at `search.js:1346-1354`) or return an empty `mode: 'empty'` payload with a header like `X-Scraper-Disabled: 1`.

2. **Wrap each `enqueuePendingHydration` call in `routes/search.js`** with `lifecycle.refreshWorkerEnabled && lifecycle.scraperEnabled`, mirroring the precedent at `routes/products.js:390`.

3. **Gate `routes/quotes.js:43-49`** behind `lifecycle.refreshWorkerEnabled && lifecycle.scraperEnabled`. When closed, return the existing payload but with `refreshing: []` and a header `X-Hydration-Disabled: 1`. This matches the `503` posture at `routes/products.js:446-450` but for the read-mostly quotes endpoint we should keep it 200 since data is available.

4. **For `POST /api/discover/search` and `POST /api/discover/resolve`** at `routes/scraper.js:52,133` — either:
   - add `requireAdmin` (these endpoints look like operator/debug surfaces; the response shape is verbose), OR
   - gate behind `lifecycle.scraperEnabled` AND keep them mounted only when explicitly enabled. Given the v1 "public users do not trigger scraping" rule from `CLAUDE.md` (Headless Worker Bootstrap Rule), `requireAdmin` is the right choice.

5. **Add `requireAdmin` to `POST /api/discover/clear-cache`** at `routes/scraper.js:375`. This is consistent with `POST /api/affiliate/configs/invalidate` (`routes/affiliate.js:216`).

6. **Defense-in-depth (optional but cheap):** add an internal `if (!lifecycle.scraperEnabled) throw new Error('SCRAPER_DISABLED')` guard at the top of `searchAllMarketplaces` in `services/amazonSearch.js` and at the top of `TruthFirstEngine.discover`/`resolve`. Belt-and-braces: future routes that forget to gate at the edge can never silently dispatch.

---

## 6. Tests needed (proposed only — not implemented)

Each new test should set `process.env` to disable workers, then assert no scraper / no enqueue happens.

1. `backend/src/routes/search.public-dispatch.test.js`
   - With `SCRAPER_ENABLED=false`: `GET /api/search?q=newquery` must not call a stubbed `searchAllMarketplaces`. Must return either stale-cache payload or `mode: 'empty'`.
   - With `SCRAPER_ENABLED=false`: `GET /api/search/expand?...` rabbit-hole must not call the stubbed scraper at either site.
   - With `REFRESH_WORKER_ENABLED=false`: neither route writes to `refresh_jobs`.

2. `backend/src/routes/quotes.public-dispatch.test.js`
   - With `REFRESH_WORKER_ENABLED=false`: `GET /api/quotes?asin=...` does not enqueue any quote/offer job.
   - With workers on: behavior is preserved (existing test, if any).

3. `backend/src/routes/discover.public-dispatch.test.js`
   - `POST /api/discover/search` and `/resolve` return 401/403 (or 503 if gated by lifecycle) without admin auth.
   - `POST /api/discover/clear-cache` returns 401/403 without admin auth.

4. Augment `backend/src/routes/products.test.js` to add a regression case asserting that `GET /api/products?deals=true` continues to honor `lifecycle.backgroundDispatchEnabled` (this guards the existing fix from regression).

5. Add an internal-guard test in `backend/src/services/amazonSearch.test.js`:
   - With `SCRAPER_ENABLED=false`, calling `searchAllMarketplaces` directly throws `SCRAPER_DISABLED` and issues no HTTP. (Only relevant if recommendation 6 is adopted.)

---

## 7. Final verdict

**`PUBLIC_DISPATCH_LEAKS_FOUND`**

Six P1 findings, two P2 findings, no P0. The previously fixed `deals=true` path is still correctly gated; the leak class survives in three other public surfaces (`/api/search`, `/api/search/expand`, `/api/quotes`) and an entire un-gated debug router (`/api/discover/*`). Severity of `/api/discover/search` and `/api/discover/resolve` is the highest because they are direct-to-scraper, anonymous, and can be driven at the per-request rate limit ceiling.

---

## 8. Can Action 2 (stale-data UI labelling) proceed safely?

**Conditional yes.**

Action 2 is a frontend UX change — it labels stale prices, freshness bands, and last-verified timestamps. It does not alter backend dispatch, and it does not depend on the leaks being fixed first to be technically correct.

However, the spirit of the work is "give users honest signals about how stale our data is". Shipping it on top of an unsealed scraper surface means:

- A user sees "Last verified 3 hours ago — refreshing in background" while in reality `/api/search` has just opportunistically re-scraped Amazon for a query that wasn't supposed to dispatch in v1.
- `/api/quotes` claims `refreshing: ['DE','IT','FR','ES']` while the worker is disabled — the orphan jobs will never drain. The UI will show "Verifying…" forever for that ASIN until cache TTL kicks in.

So:

- **Action 2 frontend code can land** without waiting on the backend fixes. It will not regress anything.
- **Before claiming Action 2 is done at runtime**, fix at least P1-A, P1-B, and P1-C (the user-facing leaks). The `/api/discover/*` leaks (P1-D, P1-E, P1-F) do not interact with the stale-data labelling surface but should be patched in the same release window because they are higher absolute severity.
- The final stale-data UI labels will only tell the truth once the backend stops opportunistically dispatching from the same routes.

Recommended sequence: land P1-A/B/C in one PR, ship Action 2 frontend in a second PR that depends on the first, and address `/api/discover/*` (P1-D/E/F) in a third PR that can ship in parallel.

---

## 9. Re-verification — 2026-05-09 (post-`3db1995`)

Spot-checked every line reference in §3 against current source. All
findings still hold. No new public dispatch sites have appeared since
the original sweep.

Confirmed against current source (`HEAD = 3db1995`):

- `backend/src/routes/search.js:1278` — `await searchAllMarketplaces(q, { marketplaces: scrapeMarketplaces })` inside the request handler, no lifecycle gate. **P1-A still open.**
- `backend/src/routes/search.js:1319,1463,1554` — `enqueuePendingHydration(...)` from request handlers, no gate. **P2 still open.**
- `backend/src/routes/search.js:1446,1540` — second and third `searchAllMarketplaces(...)` call sites in `/api/search/expand`, no gate. **P1-B still open.**
- `backend/src/routes/quotes.js:45-46` — `await enqueue({ type: 'quote', ... })` and `await enqueue({ type: 'offer', ... })` from a public `GET /api/quotes` handler, no gate. **P1-C still open.**
- `backend/src/routes/scraper.js:74` — `await engine.discover(query, marketplaces)` from public `POST /api/discover/search`, no auth, no gate. **P1-D still open.**
- `backend/src/routes/scraper.js:155-157` — `engine.resolve` / `engine.resolveCandidates` from public `POST /api/discover/resolve`, no auth, no gate. **P1-E still open.**
- `backend/src/routes/scraper.js:375` — `POST /api/discover/clear-cache` route handler with no `requireAdmin` middleware (confirmed via `grep -n requireAdmin scraper.js` returning zero matches). **P1-F still open.**
- `backend/src/server.js:200` — `app.use('/api/discover', scraperRoutes)` mounts the entire discover router on the public namespace. No router-level auth gate above it. Confirms `/api/discover/*` reachability is public.

Only safe path observed since the prior sweep:

- `backend/src/routes/products.js:217` — `if (lifecycle.backgroundDispatchEnabled) { discoverHomepageDeals(db) ... } else { res.setHeader('X-Discovery-Disabled', '1') }` is intact. Live runtime confirmed: `curl -si 'http://localhost:5001/api/products?deals=true'` returns `Content-Length: 2` and `X-Discovery-Disabled: 1` while `/api/health` reports every worker flag `false`.

**Verdict (re-affirmed): `PUBLIC_DISPATCH_LEAKS_FOUND`.**

Stale-data UI labelling can land on the frontend without regressing
anything (it does not depend on backend behavior changes), but the
released stale labels will not tell the truth at runtime until P1-A,
P1-B, and P1-C are gated. P1-D, P1-E, P1-F are higher absolute
severity and should ship in the same release window even though they
are orthogonal to the labelling work.
