# Known Gaps

Gaps are classified:
- **P0** — blocks core flow or can mislead users about price/trust
- **P1** — serious correctness, UX, or reliability issue
- **P2** — polish, hardening, or future improvement

---

## Sprint ATP Scorecard — 2026-05-14

ATP means Acceptance Test Protocol: each sprint is closed only when its
acceptance checks pass, not when the implementation merely exists.

| Sprint | Scope | Score | Status | Acceptance Gate |
| --- | --- | ---: | --- | --- |
| A | Malta egress, session context, and historical data quarantine | 66/100 | Blocked by live context proof | `/api/health/workers` shows Malta egress/session success, fragment/full PDP paths never emit totals without confirmed context, dry-run quarantine scope is known |
| B | Release proof, affiliate attribution, alerts, and operator gates | 88/100 | Mostly closed | `npm run check:release`, `BACKEND_URL=https://prezzreali.mt npm run check:release:remote`, live alert smoke with `SCRAPE_TRIGGER_SECRET` |
| C | Trust-state UI and frontend/backend contract | 90/100 | Code blockers closed | Verification meter, ProductCard confidence gating, TypeScript, frontend focused tests, backend search normalization tests |
| D | Docs, runbook, and gap ledger cleanup | 90/100 | Mostly closed | Root `OPS.md` delegates to `docs/OPS_RUNBOOK.md`, stale testing gaps removed, remaining legacy Docker/K8s references intentionally tracked as G12 |

Latest read-only production probe on 2026-05-14T20:07Z:

```text
/api/health: healthy, db.ok=true, workers enabled
/api/health/workers:
  queue.pending=5653
  pageContext.confirmed=1
  pageContext.unknown=2901
  pageContext.degradedSessionRate=0.999655
  maltaContextSignals.currentSuccess=0
```

Interpretation: Sprint A remains the release-critical blocker. Workers are
running, but Malta context is still almost entirely unconfirmed.

---

## P0 Gaps

*(all resolved — see Resolved Gaps below)*

**Release-critical product flow status (2026-05-08):** Product-card CTAs now route to `/product/:asin`, and the product page renders a marketplace decision table for Amazon.de, Amazon.it, Amazon.fr, and Amazon.es. This flow is no longer tracked as an open known gap. G18 remains the external CI blocker.

---

## P1 Gaps

### G-BOOTSTRAP-DISCONNECT (P1) — RESOLVING

`CATALOG_SEED_ASINS` consumed only by manual `npm run catalog:bootstrap`. Never wired to cron or HTTP route. 0 seed ASINs in production (`products.countDocuments({sourceMethod:'SEED'}) === 0`) despite PR #85 adding 10 high-demand ASINs.

**Fix:** PR #87 adds a daily cron at `45 3 * * *` UTC that calls `runCatalogBootstrap({ db })`. Route-based invocation rejected — would fail the audit at `catalog-bootstrap.test.js:301-314` and violate the Headless Worker Bootstrap Rule in `CLAUDE.md`.

**Status:** pending merge + deploy of PR #87. Operator runs `npm run catalog:bootstrap` once post-deploy for immediate catch-up; cron owns it from the following 03:45 UTC onwards.

### ~~G-MALTA-EGRESS-001: Malta context is 0% confirmed across prod scrapes~~ RECLASSIFIED P2 — V2 concern only

**Original symptom (2026-05-14):** Tailscale exit-node configured but proxy at `127.0.0.1:1055` not reachable from Railway container → all scrapes failed → `lastDrainAt=null` → 56,818 jobs stuck in queue.

**Secondary bug found 2026-05-18:** `TS_AUTHKEY` being set caused `getMaltaEgressConfig()` to always infer `proxyUrl=http://127.0.0.1:1055`, so `getGotScrapingProxyOptions()` returned the dead proxy even when `ALLOW_NON_MALTA_EGRESS=true`. Setting the flag alone was not enough to unblock scraping.

**Fix committed (dd97d8d):** `getGotScrapingProxyOptions()` now returns `{}` when `allowNonMaltaEgress=true`, bypassing the Tailscale proxy entirely so Railway's default EU network is used.

**V1 resolution:** Malta egress is only needed for confirmed Malta shipping costs (V2). V1 shows base prices only and never emits `totalPrice`. Scraping from Railway's EU IP is correct and sufficient for V1.

- `ALLOW_NON_MALTA_EGRESS=true` set in Railway (2026-05-18)
- `CATALOG_CRAWLER_ENABLED=true` re-enabled
- refreshWorker now drains the 56K job queue using Railway default network

**V2 work remaining (not a V1 blocker):**
- Authenticated Amazon session for confirmed Malta shipping context
- `pageContext.confirmed > 0` requires either Amazon Creators API or auth-session path
- Until Creators API (10 affiliate sales), `totalPrice` must not be emitted

**Status:** CLOSED for V1. Reopens as V2 task when Creators API eligibility is reached.

### ~~G3: Supabase Edge Functions are unreachable or orphaned~~ RESOLVED 2026-05-14

**Directory:** `supabase/functions/` (deleted)
**Resolution:** `grep -rn "supabase/functions\|createClient.*supabase\|@supabase" src/ backend/src/` returns zero matches. The `supabase/` directory has been deleted from the working tree. Closed by method "deleted orphaned directory".

### ~~G4: No unit tests for catalogCrawler.js~~ RESOLVED 2026-05-08

**File:** `backend/src/workers/catalogCrawler.js`  
**Risk:** The catalog growth mechanism is untested. A broken URL pattern in `catalogSeeds.js` silently produces no new products.  
**Resolution:** Added 13 unit tests in `backend/src/workers/catalogCrawler.test.js`. All 3 exported functions are now covered:
- `buildCatalog`: crawls seeds via getMaltaClient, returns 0 on empty seeds, skips 404 pages, skips network errors, enqueues new ASINs, does not enqueue fresh ASINs, fetches page 2 for search seeds and deduplicates.
- `enqueueStaleProducts`: enqueues stale aggregate results, returns 0 for empty results.
- `buildCatalogFromSearchMisses`: returns 0 for empty misses, enqueues discovered ASINs, handles null query without crash, catches searchAllMarketplaces failures.
The three exported functions were refactored to accept injectable deps (matching the `tickOnce` DI pattern already used in `searchRefreshWorker.js`). All 435 backend tests pass.

### ~~G5: Alert email delivery not verified in dev~~ RESOLVED 2026-05-14

**File:** `backend/src/routes/adminAlerts.js`
**Resolution:** Added `POST /api/admin/alerts/test-send` guarded by the
`x-scrape-secret` header (validated against `SCRAPE_TRIGGER_SECRET`). The
endpoint reuses the existing `sendAlertEmail` provider plumbing in
`backend/src/services/alerts.js` so operators can exercise stub/Resend
configurations end-to-end without waiting for a real price-drop alert.
Returns `{ok:true, provider, sentTo}` on success, `{ok:false, reason:'ALERT_EMAIL_DISABLED'}`
when `ALERTS_EMAIL_ENABLED=false`, 401 on bad/missing secret. Covered by
seven unit tests in `backend/src/routes/adminAlerts.test.js`.

### ~~G6: SurveyBanner is disabled but not deleted~~ RESOLVED 2026-05-14

**File:** `src/App.tsx:21`  
**Current state:** Component intentionally not mounted ("too intrusive"). Both the component (`src/components/SurveyBanner.tsx`) and its utility (`src/lib/survey/pendingSurvey.ts`) remain.  
**Risk:** A future developer might unmount it "to test it" and ship it accidentally.
**Resolution:** Both files removed previously; `grep "SurveyBanner\|pendingSurvey" src/` returns zero matches as of 2026-05-14. Closed mechanically.  
**Fix:** Either delete both files, or add a `// DISABLED: see App.tsx comment` header.

### G7: `src/lib/discoveryEngine.ts` — RESOLVED 2026-05-14

Boundary documented in `docs/MODULE_REGISTRY.md` under `## src/lib/discoveryEngine.ts`: frontend owns discovery candidates only; backend `truth-first-engine.js` owns canonical resolution; all candidates must pass through `discoveryResolverGate` before display. Import sites listed.

### G8: `quotes.js` + `quoteResolver.js` — RESOLVED 2026-05-14

Documented in `docs/MODULE_REGISTRY.md` under `## backend/src/routes/quotes.js + backend/src/services/quoteResolver.js` as the canonical Malta delivery-quote read path, mounted at `/api/quotes` (verified `backend/src/server.js:30,231`).

### ~~G9: `src/lib/productionFeaturesOverview.ts` was deleted but may be imported~~

**Verified 2026-05-08:** `grep -r "productionFeaturesOverview"` across `src/` and `backend/` found no remaining imports. Build passes. Moved to Resolved Gaps.

### ~~G-HYDRATION-QUEUE-STARVED: refresh_jobs queue never filled~~ RESOLVED 2026-05-13

**File(s):** `backend/src/cron/index.js`, `backend/src/routes/scraper.js`
**Risk:** After 24h, 3,376 ASINs were tracked but zero offers had been hydrated. Root cause: (1) the every-30min hot-lane cron queried only `marketplace_offers` (an unpopulated collection), (2) the 02:30 UTC catalog-sweep cron gated on `updatedAt < 7 days ago`, so newly-discovered rows were excluded indefinitely, and (3) no operator-callable endpoint existed to bypass cron timing.
**Resolution:**
- Added `POST /api/scraper/enqueue-pending` (secret-gated, idempotent, cap 500/call) that scans `products.prices` for `needsHydration:true OR lastChecked:null` and enqueues hydrate jobs.
- Hot-lane cron now also calls `enqueueStaleProducts()` so it sweeps the canonical `products` collection every 30 min, not just `marketplace_offers`.
- Removed the 7-day `updatedAt` gate on the catalog-sweep cron and raised its per-run limit from 500 to 2000.
- 6 new unit tests in `backend/src/routes/scraper.test.js` cover the helper.

### G-SEARCH-STALENESS: Catalog search results 5+ days stale by design

**Severity:** P1 (UX honesty)
**File(s):** `backend/src/services/freshnessPolicy.js`, `src/pages/Compare.tsx`, `src/lib/i18n/locales/en.ts`
**Risk:** v1 ships with refresh workers intentionally off (`REFRESH_WORKER_ENABLED=false`, `SEARCH_REFRESH_WORKER_ENABLED=false`). `/api/search` therefore serves whatever was cached the last time data was scraped. Observed on 2026-05-09: `ageMinutes=7111` (~5 days), `freshnessScore=expired`, `confidence=0.4`, `stale=true`. Backend signals are correct; frontend must not present stale rows as live or imply the catalog reflects current Amazon prices.
**Status:** RESOLVED 2026-05-14 (PR #83 — week3-closure).
**Resolution:** Frontend Compare page consumes `freshnessScore` and `stale` from `/api/search` responses (`src/pages/Compare.tsx:24,143-147,517,527,619-620,658-688,736-747`). Per-row `CacheFreshnessChip` renders trust band; all-stale banner appears above results; `compare.staleSuffix`, `staleLabel`, `staleRowChip`, `staleBanner` locale keys ship in `src/lib/i18n/locales/en.ts:234-239`. UX Copy Rule satisfied.

### G-SEO-SSR-001: Programmatic SEO landing pages — RESOLVED 2026-05-14 (both paths covered)

**Severity:** P1 → CLOSED
**File(s):** `vercel.json:34-37`, `backend/src/routes/seoLandingPages.js:182-228`, `src/pages/SeoLanding.tsx:161-174`
**Verified state:**
- **Crawler / first-load path:** `vercel.json` rewrites `/cheapest-amazon-for/(.*)-in-malta` to Railway, which serves a full SSR HTML page with per-slug `<title>`, OG tags, canonical URL, JSON-LD Product schema, and `Cache-Control: public, max-age=300, stale-while-revalidate=3600`.
- **Internal SPA navigation path:** `SeoLanding.tsx` uses `react-helmet-async` to set per-slug `<title>`, description, OG title/description/image, canonical link, and JSON-LD on client-side mount. Bound to the same data shape the backend renderer uses.
- **Sitemap:** `sitemap.js` ships per-slug entries.
**Resolution:** No edge middleware needed. The original concern (SPA shell to crawlers) was based on a misreading — Vercel rewrites are server-side and serve the Railway HTML to crawlers regardless of SPA state. Adding an edge middleware would have been defense-in-depth for a case that does not occur in production. Closing without code change.

---

## P2 Gaps

### G10: Limited accessibility automated tests (partially closed 2026-05-09)

Automated axe-core baseline added (`e2e/accessibility.spec.ts`,
`@axe-core/playwright`) covering homepage, compare page, and product
page for WCAG 2 A/AA `serious`/`critical` violations. The first run
cataloged 10 pre-existing baseline issues — color-contrast on the
hero, muted helpers, footer, success badge, trending chips, and two
unnamed Radix icon-only triggers on `/compare`. They are documented
in `docs/ACCESSIBILITY_BASELINE.md` (A11Y-001..A11Y-010) with planned
fixes; the spec fails on any new selector or new rule.

**Still missing:** manual WCAG review, keyboard-only navigation
tests, screen-reader announcement quality, dynamic-state contrast,
mobile (390px) accessibility scans. Locale variants and admin/donate
flows are out of scope.

### G11: No load/stress tests

The rate limiter settings are tuned based on expected traffic but have never been load-tested.

### G12: k8s manifests may be out of date

**Directory:** `k8s/`
**Risk:** The Kubernetes manifests may not reflect the current Railway-based deployment architecture. They may be aspirational or abandoned.
**Status:** BLOCKED (not unreferenced — cannot remove cleanly) — verified 2026-05-14.
**References found:** `Makefile:189` (`$(KUBECTL) apply -f k8s/`), `Makefile:202` (delete target), `DOCKER_K8S_DEPLOYMENT.md` (full deploy guide), `DOCKER_K8S_SUMMARY.md`. Production deploy pipelines (`railway.json`, `vercel.json`, CI) do NOT reference `k8s/`, but the operator-callable Makefile targets and deployment docs do. Removal requires deleting `k8s/`, the Makefile targets, and both `DOCKER_K8S_*` docs in one PR — out of scope for routine cleanup.

### G13: Cron job stagger is hardcoded

The marketplace stagger for hourly sweeps (DE@:00, ES@:15, FR@:30, IT@:45) is hardcoded and cannot be tuned without code changes.

### G14: PA API client present but scope unclear

**File:** `backend/src/services/paApiClient.js`  
**Risk:** The Amazon Product Advertising API client is present but integration with the main hydration pipeline is partial (visible in `refreshWorker.js` import). Full PA API integration for price/availability is listed in the system as aspirational.  
**Status:** PARTIALLY INTEGRATED — used as a supplement to scraping, not as a replacement.

### ~~G15: No Lighthouse CI / Core Web Vitals enforcement~~ RESOLVED 2026-05-14

**Resolution:** Added `scripts/lighthouse-ci.js` runnable via `pnpm lighthouse`. Targets `http://localhost:3001` by default (configurable via the first CLI arg or `LIGHTHOUSE_URL`). Thresholds: performance ≥ 80, accessibility ≥ 90, seo ≥ 90, best-practices ≥ 80. Exits 1 on any threshold miss with the failing category logged. `lighthouse` + `chrome-launcher` added to devDependencies; the script prints an actionable install message if either is missing so the gate is informative rather than silently skipped. Wire into pre-merge CI alongside `pnpm test`.

### ~~G16: Visual regression snapshots may be stale~~ RESOLVED 2026-05-14

**Directory:** `e2e/visual-regression.spec.ts-snapshots/`
**Resolution:** Ran `pnpm exec playwright test e2e/visual-regression.spec.ts --update-snapshots`. Four snapshots regenerated — all four viewports (320/768/1024/1440) of the `how-it-works` page. Justification: `src/pages/HowItWorks.tsx` was last touched in commit `c574c38` (verification ETA + baselines + experiments carry-over), which legitimately changed the rendered layout. Home and compare-iphone15 snapshots remain unchanged at all four viewports, confirming the regeneration is scoped to a single intended UI surface and not a brand-wide regression.

### ~~G-COPY-01: Stats truth metadata audit~~ (RESOLVED 2026-05-08)

**Resolution:** `/api/stats` now returns a `statsTruth` object with explicit
labels: `asinCountSource: 'partial'`, `offerCountSource: 'partial'`,
`deliveryCountMeaning: 'mixed'`, `lastRefreshStatus: 'fresh' | 'stale' | 'unknown'`.
The truth-level reflects what the underlying queries actually count: raw
`products` counts include stale rows (partial), and `maltaDeliverableOfferCount`
mixes confirmed/cart-simulated/inferred shipping sources (mixed). HeroStats
renders these labels — never claims "Malta-deliverable" or "Live catalog"
unless the metadata explicitly says so. Enforced by I-COPY-02 and
`src/components/HeroStats.test.tsx`.

### ~~G-COPY-02: HeroStats staleness indicator~~ (RESOLVED 2026-05-08)

**Resolution:** HeroStats now derives a refresh label from
`statsTruth.lastRefreshStatus`. Threshold is 600 seconds (10 minutes). When
stale, the eyebrow reads "Stats may be stale". When unknown, "Refresh status
unknown". Calm muted styling — no animation, no alarming color. Enforced by
`src/components/HeroStats.test.tsx`.

### ~~G-COPY-03: Non-English locale overclaims~~ (RESOLVED 2026-05-08)

**Resolution:** `it`, `mt`, `es`, `fr`, `de` locales rewritten to mirror the
English truth contract. "Spedizione Reale", "Envío Real", "Echter Versand",
"Livraison Réelle", "Konsenja Reali", and equivalents replaced with scoped
"when verified" phrasing. Page titles, footer taglines, hero subtitles, and
deals/alert subtitles updated. Enforced by `src/lib/i18n/locales.test.ts`.

### G17: Header logo PNGs are oversized (~700–822KB each)

**Files:**
- `public/prezzreali-logo.png` — 822KB → **39KB** (512×170, RGBA PNG)
- `public/prezzreali-logo-dark.png` — 699KB → **30KB** (512×170, RGBA PNG)

**Risk (resolved):** Logos are loaded in the header on every page. Original ~800KB assets meaningfully degraded LCP on slow connections.

**Status:** RESOLVED 2026-05-09 (Lane D).

**Resolution:** Both PNGs downsampled to 512px wide (header renders at ≤44px tall, so 512px provides retina headroom). `src/components/Header.tsx` updated with explicit `width`/`height` attributes (`512`/`170`), `decoding="async"`, and `fetchPriority="high"` to prevent layout shift and prioritize header LCP. Total static asset weight reduced by ~1.45MB. SVG replacement remains a future option owned by design.

### G18: CI strategy — RESOLVED 2026-05-12

Decision: GitHub Actions abandoned permanently. CircleCI abandoned. Pre-commit hook (.githooks/pre-commit) is the sole CI gate — runs tsc + frontend tests + backend tests on every commit. Sufficient for solo developer workflow. No remote CI required.

---

## Resolved Gaps (2026-05-13)

### G-VERIFICATION-001 — No continuous price verification — RESOLVED 2026-05-13

**Problem before resolution:** Phase 1 sanity guards (delivery > 45 days, basePrice outside €0.50–€50k, session_suspect, cross-marketplace divergence) fired only at hydration time. Rows persisted before Phase 1 shipped retained bad data indefinitely, and rows flagged `needsReverification=true` had no automatic re-hydration path — the flag was a tombstone, not a queue.

**Resolution:** Phase 1 + Phase 2 of the price verification remediation closed this gap:

- 4 sanity guards run on every hydration (delivery, price bracket, session quality, cross-marketplace consistency) — `backend/src/services/productHydrator.js` + `backend/src/services/sessionQuality.js` + `backend/src/workers/refreshWorker.js`.
- `needsReverification` flag triggers automatic high-priority requeue via the hourly `reverificationSweep` cron — `backend/src/cron/reverificationSweep.js` (capped at 200 enqueues per cycle).
- A successful re-hydration whose result passes every guard explicitly clears `needsReverification=false` via `passesAllVerificationGuards` in `refreshWorker.js`. Failed re-hydrations leave the flag truthy so the sweep retries next cycle.
- `GET /api/health/reverification` exposes queue state (pending count, oldest row age, last sweep timestamp + status) to ops.
- One-shot migration `backend/scripts/migrate-reverification-flag.js` retroactively flags rows that pre-date Phase 1.

PRs: Phase 1 (#30 backend guards, #32 UI tests) and this PR (sweep + endpoint + migration). New invariants: INV-PRICE-001, INV-PRICE-002.

---

## Resolved Gaps (2026-05-08)

### GR10 (was P1): Amazon IT/ES shipping extraction false-negatives

**Resolved in:** `backend/src/services/productHydrator.js`
**Root cause (two bugs):**
1. `entrega` (Spanish "delivery") was absent from Pattern A, Pattern B, Pattern C, and the free-shipping regex. "Entrega: 7,99 €" and "€7,99 entrega martes" produced null — parser failure silently became "shipping not stated".
2. The `isCrossBorderMalta` guard at Pattern A used the shipping-label whitelist `/(shipping|versand|spedizione|envío|frais)/i`, which did not include `consegna` (IT) or `entrega` (ES). Pattern A correctly matched "€9,99 consegna Tuesday, 7 May", then the guard asked "is there an explicit shipping label?" — said NO because `consegna` was not in the list — and suppressed the match.
DE/FR worked because `lieferung`/`versand` (DE) and `livraison`/`frais de port` (FR) were in all three patterns and in the guard whitelist.
**Fix:**
- `entrega` added to Pattern A, Pattern B (with optional destination phrase support: `entrega(?:\s+[a-zA-ZÀ-ž]+)*`), Pattern C, and free-shipping regex.
- `consegna` and `entrega` added to the isCrossBorderMalta guard's shipping-label whitelist.
- `shippingFailureReason` field added to `logger.info('Shipping extraction outcome')` to distinguish `LOCALE_PATTERN_MISS` from `SHIPPING_NODE_NOT_FOUND` and other failure modes.
**Tests added:** 20 new tests in `backend/src/services/productHydrator.test.js` covering IT/ES patterns, decimal comma parsing, the isCrossBorderMalta guard regression, and DE/FR non-regression.



### GR7 (was G1 P0): Mock data in TruthFirstEngine has no production guard

**Resolved in:** `backend/src/engines/truth-first-engine.js:_getMockDiscoveryCandidates`  
**Root cause:** `_getMockDiscoveryCandidates` had no environment check — fake ASINs (iPhone, MacBook, AirPods) could surface in results if any code path called it in production.  
**Audit finding:** Method was defined but never called from `discoverCandidates()` path. `/api/discover` is production-exposed but calls `_discoverMarketplaceCandidates` (real scrape), not the mock method. Risk was latent (future code path), not active.  
**Fix:** Added `if (process.env.NODE_ENV === 'production') return [];` as first executable line. Confirmed: production returns `[]`, test/dev returns mock candidates. 5 tests added in `truth-first-engine.test.js`.

### GR8 (was G2 P0): Exchange rates hardcoded without staleness labelling

**Resolved in:** `backend/src/engines/product-resolver.js:43–90`  
**Root cause:** (a) `EXCHANGE_RATE_DATE = new Date().toISOString()...` set the date to today at each module load — hiding actual snapshot age. (b) No env override mechanism. (c) No staleness detection or labelling.  
**Fix (minimal, no live API):**
- `EXCHANGE_RATE_DATE` is now the literal snapshot date `'2026-05-08'` (not `new Date()`)
- `EXCHANGE_RATE_SOURCE` derived: `'env'` if operator supplied via env vars, `'snapshot'` if within `STALE_RATE_DAYS` (30d), `'snapshot-stale'` beyond threshold
- `price_conversion_source` field added to resolver output when `currency_original !== 'EUR'`
- Env overrides: `EXCHANGE_RATE_GBP_TO_EUR`, `EXCHANGE_RATE_USD_TO_EUR`, `EXCHANGE_RATE_DATE` documented in `.env.production.example`
- Named exports `EXCHANGE_RATES`, `EXCHANGE_RATE_DATE`, `EXCHANGE_RATE_SOURCE`, `EXCHANGE_RATE_AGE_DAYS`, `STALE_RATE_DAYS` added for test introspection
- 7 tests added to `product-resolver.test.js`
**Remaining:** Live exchange-rate API integration not added (no approved ops pattern). `snapshot-stale` label surfaces the problem; rate update is still manual via env var.

### GR9 (was G9 P1): productionFeaturesOverview.ts deleted but may be imported

**Resolved in:** Verification only  
**Verified 2026-05-08:** `grep -r "productionFeaturesOverview"` across `src/` and `backend/` (all `.ts`/`.tsx`/`.js`/`.jsx`) found zero matches. No import repair needed. Build passes.

### GR1 (was P0): getCatalogMatches phrase-regex failure

**Resolved in:** `backend/src/routes/search.js:getCatalogMatches`  
**Root cause:** Phrase regex `/samsung tv/i` missed multilingual catalog titles ("Samsung GU55 LED Fernseher").  
**Fix:** Replaced with token-AND + synonym-OR query via `buildCatalogTokenQuery` from `backend/src/utils/queryNormalizer.js`. "samsung tv" now matches any title containing `tv|television|fernseher|televisore|…` AND `samsung`.

### GR2 (was P0): No synonym expansion layer

**Resolved in:** `backend/src/utils/queryNormalizer.js` (new module)  
**Root cause:** No mechanism to expand "tv" → fernseher/televisore/téléviseur etc. before catalog query.  
**Fix:** `TERM_REGISTRY` maps tokens to synonym sets. `normalizeForSearch` returns `synonymsApplied` consumed by `buildCatalogTokenQuery`.

### GR3 (was P0): VerificationMeter shows misleading copy when confirmed===0

**Resolved in:** `src/components/compare/VerificationMeter.tsx:64`  
**Root cause:** `hydrationTimedOut` branch used `verify.partial` ("Some markets still verifying") even when 0 prices were confirmed — user saw optimistic copy with no data.  
**Fix:** Added `confirmed===0` branch using new `verify.partialNone` key ("Could not confirm Malta delivery — prices are estimates only").

### GR4 (was P1): Frontend catalog fallback surfaces wrong product types

**Resolved in:** `src/pages/Compare.tsx:317`  
**Root cause:** `searchProducts(query, catalog)` scores Samsung phones ~300 for "samsung tv" (brand token match), populating `results` state and triggering VerificationMeter.  
**Fix:** Applied `isTitleCompatibleWithIntent` filter from `src/lib/queryNormalizer.ts` after `searchProducts` to exclude type-incompatible titles.

### GR5 (was P1): No-results state gave no explanation of catalog miss

**Resolved in:** `src/components/compare/CompareEmptyStates.tsx:NoResultsBlock`  
**Fix:** Added honest "Not in our catalog yet" alert + `catalogMissLogged` indicator so users understand that zero results ≠ product unavailable.

### GR6 (was P1): Malta filter exclusion not surfaced to caller

**Resolved in:** `backend/src/services/amazonSearch.js:searchAllMarketplaces`  
**Fix:** Return now includes `maltaFilterApplied: true` and `candidateCountBeforeFilter` so callers know the p_85:430580031 filter was active.

### GR11 (was R1): CompareLoadingState skeleton showed fake progress position

**Resolved in:** `src/components/compare/CompareLoadingState.tsx`  
**Root cause:** `<div className="h-2 w-2/3 animate-pulse" />` implied 67% completion — a fabricated number that misled users about actual verification progress.  
**Fix:** Replaced with `w-full opacity-60 animate-pulse` (indeterminate pulse with no position implication). Motion design rule now prohibits static `w-N/M` inside progress bars.

### GR13 (was P1): Backend blocked on DB/worker startup

**Resolved in:** `backend/src/server.js` (Phase 1–4 backend startup fix, 2026-05-08)
**Root cause:** `app.listen()` was called after MongoDB connection and worker initialization. A slow or unavailable Atlas connection could prevent the process from binding, making `/health` unreachable and the Railway health check fail.
**Fix:** `app.listen()` now precedes all DB and worker bring-up. `connectDatabaseWithTimeout` enforces an 8-second ceiling. `/health` returns 200 with `{ db: 'down' }` when MongoDB is unreachable. Disabled workers log once and are silent thereafter. Public rehydrate/ingest routes return 503 when worker flags are off. Dry-run CLIs added: `catalog:bootstrap:dry`, `delivery:hydrate:dry`, `worker:status`.
**Enforced by:** INV-WORKER-003 in `docs/INVARIANTS.md`.

### GR12 (was R2): Search CTA experiment served "Find Cheapest Price" to 50% of users

**Resolved in:** `src/components/SearchBar.tsx`, `src/lib/i18n/locales/{en,de,it,es,fr,mt}.ts`  
**Root cause:** `search_cta_copy` experiment had `control` bucket (50%) serving `t('search.button.cheapest')` = "Find Cheapest Price". The system cannot guarantee market-wide cheapest when shipping is unconfirmed or coverage is partial.  
**Fix:**
- `buttonLabel` in `SearchBar.tsx` always uses `t('search.button')` regardless of variant.
- `search.button.cheapest` translation key retired and removed from all 6 locale files.
- I12 invariant added to `docs/INVARIANTS.md`.
- CTA Truth Rule added to `CLAUDE.md`.
- Experiment infrastructure retained for future truthful copy tests.
