# Module Registry

Each module is documented with: ownership, what it is/is not allowed to do, public interface, dependencies, tests, risks, and extension notes.

Status codes: `CANONICAL` | `LEGACY` | `TEST_ONLY` | `DEV_ONLY` | `DUPLICATE_SUSPECTED` | `DEPRECATED` | `UNKNOWN`

---

## backend/src/server.js

**Status:** CANONICAL  
**Owner responsibility:** Express app bootstrap. Wires middleware, routes, workers, and cron.  
**What it may do:** Register routes, apply global middleware, start listeners, initiate graceful shutdown.  
**What it must not do:** Contain business logic. All logic belongs in routes or services.  
**Public exports:** `default app` (for testing)  
**Inputs:** `process.env.*`, MongoDB connection  
**Outputs:** HTTP server on `PORT` (5001 dev, Railway-assigned prod)  
**Dependencies:** All route files, all workers, cron/index.js, db/connection.js, config/maltaEgress.js  
**Used by:** Railway process start command  
**Related tests:** None directly; integration tests use the routes  
**Runtime risks:** `SKIP_DB=true` is blocked in production. Port must be 5001 in dev (Vite proxy is hardwired). Workers start unconditionally even when scraper is disabled.  
**Debugging notes:** On startup, reads `assertMaltaEgressReady()`. If it throws, server exits. Check `PROXY_*` env vars or set `ALLOW_NON_MALTA_EGRESS=true`.  
**Extension notes:** Adding a new route requires: create route file, import in server.js, `app.use('/api/...', newRouter)`. Apply `dataLimiter` to data-heavy routes.

---

## backend/src/routes/search.js

**Status:** CANONICAL  
**Owner responsibility:** Unified search pipeline. Owns cache-lookup, catalog-lookup, live-scrape, stale-cache-fallback, and affiliate-link-fallback logic.  
**What it may do:** Read/write `search_cache` and `products`, call `amazonSearch.js`, enqueue hydration jobs.  
**What it must not do:** Return unvalidated user input. Enqueue hydration on cache-hit paths (read-only by design, prevents scrape amplification).  
**Public exports:** `validateQuery`, `validateLimit`, `validateCursor`, `validateMarketplaces`, `normalizeProductForResponse`, `rankProducts`, `relevanceScore`, `dedupeVariants`, `filterRelevant`, `pageProducts`, `enqueueHydrationForProducts`, `refreshSearchCacheFor`, `buildSearchStatusSnapshot`, `parseOffsetFromQuery`, `_clearEnqueueDedupeForTests`  
**Inputs:** `GET /api/search?q&limit&cursor&marketplace`  
**Outputs:** `{ mode, query, products[], pagination, scrapedMarketplaces[], blockedMarketplaces[], cachedAt? }`  
**Dependencies:** amazonSearch.js, refreshQueue.js, cacheMetrics.js, config/affiliate.js, db/connection.js  
**Used by:** Frontend `src/lib/api/search.ts`  
**Related tests:** `backend/src/routes/search.test.js`, `search.enqueue.test.js`  
**Runtime risks:** Live scrape path is rate-limited (20/min/IP + 60/min + 600/15min). Self-DoS guard: 30s dedupe window per (asin, marketplace) for hydration enqueue. Search version 4 — old cache entries silently miss.  
**Debugging notes:** `mode` field in response tells you which path fired: `catalog`, `scraped-cached`, `scraped-live`, `amazon-search`. If `degraded: true` is present, the live scrape failed and the response is stale.  
**Extension notes:** Adding a marketplace: update `TRACKED_MARKETPLACES`, `MARKETPLACE_DOMAINS`, update `SEARCH_CACHE_VERSION` to invalidate old caches.

---

## backend/src/routes/products.js

**Status:** CANONICAL  
**Owner responsibility:** Product CRUD and user-triggered rehydration.  
**What it may do:** Read/write `products`, enqueue hydration jobs, trigger homepage deal discovery.  
**What it must not do:** Expose honeypot products in the list response (`_honeypot: {$ne: true}` filter is mandatory).  
**Public exports:** `validateRehydrateInput`, `markRowsVerificationPending`, `getDiscoveryState`, `_resetDiscoveryState`  
**Inputs:** GET/POST/PUT/DELETE `/api/products`, POST `/api/products/:asin/rehydrate`  
**Outputs:** Product documents, rehydrate confirmation  
**Dependencies:** dealDiscovery.js, refreshQueue.js, db/connection.js, utils/auth.js  
**Used by:** Frontend `src/lib/api/products.ts`, Admin panel  
**Related tests:** `backend/src/routes/products.test.js`  
**Runtime risks:** Ingest endpoint is public (rate-limited 20/min). Rehydrate is rate-limited 10/min. Deal discovery runs async and non-blocking; failures set `X-Discovery-Stale` header.  
**Debugging notes:** `?deals=true` triggers async discovery AND applies confirmed-Malta-delivery filter. The `dealScore` aggregate is computed in MongoDB pipeline (not in JS). Products with `_honeypot: true` are excluded from listing but accessible by ASIN direct lookup.  
**Extension notes:** New sort modes for `?deals=true` require updating the `$sort` stage in the aggregation pipeline.

---

## backend/src/services/productHydrator.js

**Status:** CANONICAL  
**Owner responsibility:** Single-product Malta-aware price extraction. Fetches one Amazon product page and writes normalized price data.  
**What it may do:** HTTP fetch via Malta-context session, parse HTML with Cheerio, update `products.prices[]`.  
**What it must not do:** Invent shipping numbers when not extractable. Must leave `shippingPrice: null` and `totalPrice: null` when Malta shipping is not shown.  
**Public exports:** `hydrate(asin, marketplace, options)`  
**Inputs:** ASIN string, marketplace code (DE/IT/FR/ES), options  
**Outputs:** Normalized price row written to MongoDB  
**Dependencies:** amazonSession.js, shippingCache.js, failureCache.js, config/affiliate.js, paApiClient.js, workerMetrics.js  
**Used by:** refreshWorker.js  
**Related tests:** `services/__fixtures__/extraction.regression.test.js` (fixture-based HTML regression tests)  
**Runtime risks:** Amazon DOM changes silently break extraction. The canary cron (`canaryCheck.js`) catches this within 6h. `DUMP_HYDRATION_FAILURES=1` env var dumps raw HTML for debugging.  
**Debugging notes:** If prices appear null for a marketplace: (1) check if marketplace is blocked (`isMarketplaceBlocked`), (2) check failure cache (`failureCache.js`), (3) enable `DUMP_HYDRATION_FAILURES=1` and inspect captured HTML, (4) run extraction regression tests with updated fixture.  
**Extension notes:** To add a new extraction signal (e.g., a new "no shipping to Malta" message), add the pattern to `NO_MALTA_PATTERNS` array in this file.

---

## backend/src/workers/refreshWorker.js

**Status:** CANONICAL  
**Owner responsibility:** Drains the `refresh_jobs` queue. Claims jobs, calls `productHydrator.js`, records results.  
**What it may do:** Claim, process, complete, or retry jobs. Track per-marketplace concurrency.  
**What it must not do:** Bypass the circuit breaker. Process more than 2 concurrent jobs per marketplace.  
**Public exports:** `runForever`, `stopRefreshWorker`, `shouldSkipAsFresh`  
**Inputs:** `refresh_jobs` collection  
**Outputs:** Updated `products.prices[]`, `workerMetrics` records  
**Dependencies:** productHydrator.js, refreshQueue.js, workerMetrics.js, freshnessPolicy.js, amazonSession.js, failureCache.js, paApiClient.js  
**Used by:** server.js (started unconditionally)  
**Related tests:** `backend/src/workers/refreshWorker.test.js`  
**Runtime risks:** If `stopRefreshWorker` is not called on SIGTERM, the process may stay alive. Error classification (`classifyErrorReason`) determines retry delay. "No title" errors are classified as captcha (5min backoff), not parse_failure (30s backoff).  
**Debugging notes:** Worker logs each job with `{asin, marketplace, type}`. Retry counter visible in `refresh_jobs` collection. `reclaimStuck()` runs on startup to reclaim jobs stuck in `in_progress` from a crashed previous instance.  
**Extension notes:** Adding a new job type: add a case in the job dispatch switch inside `runForever`.

---

## backend/src/workers/searchRefreshWorker.js

**Status:** CANONICAL  
**Owner responsibility:** Keeps `hot_queries` warm in `search_cache`. Prevents cold-miss on common searches.  
**What it may do:** Read `hot_queries`, call `refreshSearchCacheFor` from search.js.  
**What it must not do:** Run during `SKIP_SEARCH_REFRESH=true`. Outpace the circuit breaker.  
**Public exports:** `runSearchRefreshForever`, `stopSearchRefreshWorker`  
**Inputs:** `hot_queries` collection  
**Outputs:** Updated `search_cache` entries  
**Dependencies:** routes/search.js (refreshSearchCacheFor), hotQueries.js  
**Used by:** server.js  
**Related tests:** `backend/src/workers/searchRefreshWorker.test.js`  
**Runtime risks:** Single-concurrent by design (polite pacing). Skipping via `SKIP_SEARCH_REFRESH=true` means hot queries will cache-miss until a real user triggers them.  
**Debugging notes:** If a hot query returns stale results, check: (1) is the worker running? (2) is the marketplace blocked? (3) is `SKIP_SEARCH_REFRESH=true`?

---

## backend/src/workers/catalogCrawler.js

**Status:** CANONICAL  
**Owner responsibility:** Discovers new ASINs from category/bestseller pages and from search-miss queries.  
**What it may do:** Scrape Amazon category pages, persist new product shells, enqueue hydration.  
**What it must not do:** Overwrite existing product data (uses `$setOnInsert` for new docs).  
**Public exports:** `buildCatalog`, `enqueueStaleProducts`, `buildCatalogFromSearchMisses`  
**Inputs:** `config/catalogSeeds.js` (seed URLs), `search_misses` collection  
**Outputs:** New entries in `products`, hydration jobs in `refresh_jobs`  
**Dependencies:** amazonSearch.js, amazonSession.js, db/connection.js  
**Used by:** cron/index.js (daily 03:30 and 05:00 UTC)  
**Related tests:** None found  
**Runtime risks:** Disable in dev with `SKIP_CATALOG_CRON=true`. Runs after Malta egress is confirmed. WAF blocks are possible on large crawls.  
**Debugging notes:** Check `cron_runs` collection for `catalog-discovery` entries to verify it ran.  
**Extension notes:** To add new seed categories: edit `backend/src/config/catalogSeeds.js`.

---

## backend/src/engines/truth-first-engine.js

**Status:** CANONICAL  
**Owner responsibility:** Manages the discovery → resolution → validation pipeline for the older scraper endpoint (`/api/discover`).  
**What it may do:** Discover candidates, resolve products, check Malta deliverability.  
**What it must not do:** Show unverified products to users. Mix discovery phase outputs with resolution phase outputs.  
**Public exports:** `TruthFirstEngine` class, `DiscoveryCandidate`, `ResolvedProduct`  
**Inputs:** query string, marketplaces array  
**Outputs:** Discovery candidates (unverified), resolved products (verified)  
**Dependencies:** engines/amazon-resolver.js, services/amazonSession.js, engines/malta-deliverability.js, engines/truth-first-types.js  
**Used by:** routes/scraper.js  
**Related tests:** `engines/product-resolver.invariants.test.js`, `engines/product-resolver.test.js`  
**Runtime risks:** Contains `_getMockDiscoveryCandidates` — mock data hardcoded in production class. Must never be called in production paths. This method is only reached when `_discoverMarketplaceCandidates` returns empty and is not protected by a production guard. **RISK: mock data leakage.**  
**Debugging notes:** Check `discovery_cache` and `resolution_cache` collections. Cache TTLs: discovery=1h, resolution=24h.  
**Extension notes:** This engine is used only by the `/api/discover` route (not the main search pipeline). The main pipeline uses `services/amazonSearch.js` + `services/productHydrator.js` directly.

---

## backend/src/engines/product-resolver.js

**Status:** CANONICAL  
**Owner responsibility:** Resolves a single (asin, marketplace) pair to a normalized price record.  
**What it may do:** Apply exchange rates, estimate shipping from static tables, check Malta deliverability.  
**What it must not do:** Override `hard_unavailable` when ambiguous. Report a total price without confirmed shipping.  
**Public exports:** `ProductResolver` class  
**Inputs:** asin, marketplace, delivery_country  
**Outputs:** `{ asin, marketplace, availability, base_price_eur, shipping_eur, total_price_eur, delivery_days, confidence, last_checked, source }`  
**Dependencies:** engines/amazon-resolver.js, engines/malta-deliverability.js  
**Used by:** engines/truth-first-engine.js  
**Related tests:** `engines/product-resolver.invariants.test.js`, `engines/product-resolver.test.js`  
**Runtime risks:** Exchange rates are hardcoded (EXCHANGE_RATE_DATE). Standard shipping costs are static estimates — not confirmed. Confidence < 0.7 when fallback shipping is used.  
**Debugging notes:** `confidence` field in output indicates data quality. If < 0.7, the shipping was estimated, not confirmed.  
**Extension notes:** To use live exchange rates: replace `EXCHANGE_RATES` object with a live API call.

---

## backend/src/services/amazonSearch.js

**Status:** CANONICAL  
**Owner responsibility:** Scrapes Amazon search results pages across multiple marketplaces and returns raw card data.  
**What it may do:** Fetch search results, parse ASIN/title/price from result cards, track blocked/failed marketplaces.  
**What it must not do:** Return results from marketplaces outside the allowed set (DE/IT/FR/ES).  
**Public exports:** `searchAllMarketplaces(query, options)`  
**Inputs:** query string, options (marketplaces, page)  
**Outputs:** `{ cards[], blockedMarketplaces[], failedMarketplaces[] }`  
**Dependencies:** amazonSession.js  
**Used by:** routes/search.js, workers/searchRefreshWorker.js, workers/catalogCrawler.js  
**Related tests:** `services/amazonSearch.test.js`  
**Runtime risks:** Amazon may block or return CAPTCHA. `blockedMarketplaces` and `failedMarketplaces` in output must be surfaced to the user via `marketplaceLinks` fallback.  
**Debugging notes:** If a marketplace is consistently in `failedMarketplaces`, check the circuit breaker state and proxy configuration.

---

## backend/src/services/amazonSession.js

**Status:** CANONICAL  
**Owner responsibility:** Malta-context guest session management. Maintains one session per marketplace with circuit breaker per marketplace.  
**What it may do:** Create/reuse HTTP clients configured with Malta-specific headers, track failures, block a marketplace when failure threshold is exceeded.  
**What it must not do:** Share sessions across marketplaces. Bypass the circuit breaker.  
**Public exports:** `getMaltaClient`, `resetSession`, `isMarketplaceBlocked`, `recordMarketplaceFailure`, `recordMarketplaceSuccess`, `recordMarketplaceMetric`, `warmAllSessions`  
**Inputs:** marketplace code  
**Outputs:** `{ client, sessionInfo }` where client is an axios instance  
**Dependencies:** config/maltaEgress.js  
**Used by:** productHydrator.js, amazonSearch.js, truth-first-engine.js  
**Related tests:** `services/amazonSession.test.js`  
**Runtime risks:** Circuit breaker state is in-memory. A server restart clears all circuit breaker state. Amazon bot detection can block sessions silently (returns 200 with CAPTCHA page).  
**Debugging notes:** Check `isMarketplaceBlocked(marketplace)` to see if a marketplace is currently blocked. The canary check resets blocked state when a canary ASIN succeeds.

---

## backend/src/services/refreshQueue.js

**Status:** CANONICAL  
**Owner responsibility:** MongoDB-backed priority job queue for hydration work.  
**What it may do:** Enqueue, claim, complete, retry, or fail jobs. Boost starving NORMAL jobs to HIGH.  
**What it must not do:** Allow duplicate pending jobs for the same (type, asin, marketplace, mode). Force `true` promotes an existing pending job rather than duplicating it.  
**Public exports:** `enqueue`, `claimNext`, `claimNextBatch`, `claimByAsin`, `complete`, `reclaimStuck`, `retry`, `PRIORITY`  
**Inputs:** Job objects `{ type, asin, marketplace, priority, mode, force, reason }`  
**Outputs:** Updated `refresh_jobs` collection  
**Dependencies:** db/connection.js, services/freshnessPolicy.js  
**Used by:** refreshWorker.js, routes/products.js, routes/search.js, cron/index.js  
**Related tests:** None found directly; covered via refreshWorker tests  
**Runtime risks:** Jobs left in `in_progress` after a crash are reclaimed by `reclaimStuck()` on next startup. Starvation prevented by boosting NORMAL→HIGH after 30s.  
**Debugging notes:** Query `refresh_jobs` collection: `{status: "in_progress"}` should be empty after a clean shutdown. `{status: "failed", retries: {$gte: 5}}` shows permanently failed jobs.

---

## backend/src/services/alertsç.js (alerts.js)

**Status:** CANONICAL  
**Owner responsibility:** Price-watch alert management: find firing alerts, format emails, send via SMTP.  
**What it may do:** Query `product_alerts` and `products`, compute cheapest delivered total, send emails.  
**What it must not do:** Send emails in dev unless `ALERT_EMAIL_ENABLED=true`.  
**Public exports:** `findFiringAlerts`, `formatAlertEmail`, `issueUnsubscribeToken`, `sendAlertEmail`  
**Used by:** cron/index.js (daily 06:00 UTC)  
**Related tests:** `services/alerts.test.js`

---

## backend/src/services/canaryCheck.js

**Status:** CANONICAL  
**Owner responsibility:** Validates Amazon scraping health. Fetches a known-stable ASIN per marketplace and asserts non-null basePrice.  
**What it may do:** Run a full hydration on a known ASIN, check result, log WARN if basePrice is null.  
**What it must not do:** Persist canary results as real product data (canary ASINs should have `_honeypot: true`).  
**Public exports:** `runCanaryCheck(marketplace)`  
**Used by:** cron/index.js (every 6h staggered)  
**Related tests:** `services/canaryCheck.test.js`  
**Debugging notes:** If canary returns null basePrice on a non-blocked marketplace, Amazon DOM likely changed. Inspect captured HTML with `DUMP_HYDRATION_FAILURES=1`.

---

## backend/src/config/affiliate.js

**Status:** CANONICAL  
**Owner responsibility:** Single source of truth for Amazon affiliate tags.  
**What it may do:** Read `AMAZON_AFFILIATE_TAG_DE/IT/FR/ES` from env vars.  
**What it must not do:** Start in production without all 4 tags set (throws on startup).  
**Public exports:** `AFFILIATE_TAGS` object `{ DE, IT, FR, ES }`  
**Used by:** productHydrator.js, routes/search.js, routes/search.js (fallback URLs)  
**Related tests:** `config/affiliate.test.js`  
**Extension notes:** Affiliate tag for all EU marketplaces is `mt010203-21`. Set via env vars.

---

## backend/src/config/maltaEgress.js

**Status:** CANONICAL  
**Owner responsibility:** Validates Malta egress proxy configuration on server startup.  
**What it may do:** Read `PROXY_HOST`, `PROXY_PORT`, `PROXY_USER`, `PROXY_PASS`, `ALLOW_NON_MALTA_EGRESS`, `ENABLE_SCRAPER`.  
**What it must not do:** Allow production scraping without a Malta egress path.  
**Public exports:** `assertMaltaEgressReady()` → `{ hasProxy, allowNonMaltaEgress, scraperDisabled }`  
**Used by:** server.js  
**Related tests:** `config/maltaEgress.test.js`

---

## backend/src/config/catalogSeeds.js

**Status:** CANONICAL  
**Owner responsibility:** Seed URLs for the catalog crawler.  
**What it may do:** Export arrays of Amazon category/bestseller page URLs per marketplace.  
**Extension notes:** Add new product categories here to grow the catalog.

---

## backend/src/middleware/denyList.js

**Status:** CANONICAL  
**Owner responsibility:** Rejects requests to sensitive paths (`.git/`, `.env`, `package.json`, etc.) before they reach any route handler. Returns 404 (not 403) to avoid confirming existence.  
**Used by:** server.js (first in middleware chain)  
**Related tests:** `middleware/denyList.test.js`

---

## backend/src/cron/index.js

**Status:** CANONICAL  
**Owner responsibility:** Registers all cron schedules. Single file for all scheduled tasks.  
**Extension notes:** All new scheduled jobs must be registered here. Follow the `writeCronRunSuccess` pattern so the health check can verify them.  
**Debugging notes:** Query `cron_runs` collection for `{ name, finishedAt }` to see last successful run per cron.

---

## backend/src/utils/auth.js

**Status:** CANONICAL  
**Owner responsibility:** `requireAdmin` middleware for admin-only routes.  
**What it may do:** Check `Authorization: Bearer <token>` against `ADMIN_SECRET` env var.  
**What it must not do:** Expose the admin secret in responses or logs.  
**Related tests:** Covered implicitly by route tests that use admin endpoints.

---

## backend/src/db/connection.js

**Status:** CANONICAL  
**Owner responsibility:** MongoDB connection singleton.  
**Public exports:** `connectDatabase()`, `getDatabase()`  
**Used by:** All route and service files that need DB access.  
**Debugging notes:** Call `getDatabase()` only after `connectDatabase()` has resolved. `SKIP_DB=true` bypasses connection (forbidden in production).

---

## src/App.tsx

**Status:** CANONICAL  
**Owner responsibility:** React app root. Wires providers, router, and lazy-loaded routes.  
**Used by:** src/main.tsx  
**Notes:** TanStack Query client configured with `staleTime: 60s`, `gcTime: 5min`, `refetchOnWindowFocus: false`.

---

## src/pages/Compare.tsx

**Status:** CANONICAL  
**Owner responsibility:** Main search and price comparison page. Manages mode (default/discovery-exploration/discovery-transition/comparison), hydration state, filters, and pagination.  
**Dependencies:** useProducts, useCompareSearchPolling, useHydrationTimeout, useFilteredProducts, useUrlFilters, searchApi, ProductCard, SearchFilters, VerificationMeter, etc.  
**Related tests:** `src/pages/Compare.flow.test.tsx`, `src/pages/Compare.invariants.test.tsx`  
**Notes:** `SurveyBanner` is intentionally unmounted. Mode transitions drive the discovery flow animation.

---

## src/hooks/useCompareSearchPolling.ts

**Status:** CANONICAL  
**Owner responsibility:** Polls `/api/search` endpoint for fresh hydration state after initial results are loaded.  
**Notes:** Polling stops when all rows are hydrated or when hydration times out (see `useHydrationTimeout`).

---

## src/hooks/useHydrationTimeout.ts

**Status:** CANONICAL  
**Owner responsibility:** Tracks the hydration patience budget. Signals timeout when pending hydration rows have not resolved within the configured window.  
**Related tests:** `src/hooks/useHydrationTimeout.test.ts`  
**Extension notes:** Timeout budget constants live in `src/lib/verification/budget.ts`.

---

## src/hooks/useHydrationStream.ts

**Status:** CANONICAL  
**Owner responsibility:** Consumes the `/api/search/stream` SSE endpoint for real-time hydration updates.  
**Related tests:** `src/hooks/useHydrationStream.test.ts`

---

## src/lib/searchScoring.ts

**Status:** CANONICAL  
**Owner responsibility:** Client-side relevance scoring and product ranking. Used to re-rank API results on the frontend.  
**Related tests:** `src/lib/searchScoring.test.ts`  
**Notes:** Backend also does relevance scoring (`relevanceScore` in routes/search.js). Frontend scoring is a secondary pass for client-side filter state.

---

## src/lib/maltaShippingRestrictions.ts

**Status:** CANONICAL  
**Owner responsibility:** Client-side detection of known Malta shipping restriction signals.  
**Related tests:** `src/lib/maltaShippingRestrictions.test.ts`

---

## src/lib/api/client.ts

**Status:** CANONICAL  
**Owner responsibility:** Base API client. Sets base URL, headers, and handles auth tokens.  
**Used by:** All `src/lib/api/*.ts` files.

---

## src/lib/discoveryEngine.ts

**Status:** CANONICAL (frontend-only discovery emitter)
**Role:** Frontend-only discovery candidate emitter. Fetches Amazon `/s?k=` pages via `VITE_SCRAPER_ENDPOINT` (when set) or `DOMParser`. Filters accessories/sponsored. Emits `DiscoveryCandidate[]` for resolver handoff.
**Boundary:** Frontend owns discovery candidates only. Backend `truth-first-engine.js` owns canonical resolution. These two surfaces do not mirror each other and can disagree on the candidate set. All candidates MUST pass through `src/lib/discoveryResolverGate.ts` before display. Never bypass the gate.
**Import sites:** `src/components/DiscoveryExploration.tsx`, `src/lib/discoveryResolverGate.ts`, `src/pages/Compare.tsx`
**Related tests:** `src/lib/discoveryEngine.invariants.test.ts`

---

## backend/src/routes/quotes.js + backend/src/services/quoteResolver.js

**Status:** CANONICAL
**Role:** Read-only Malta delivery-quote layer. `quotes.js` returns persisted `delivery_quotes` per marketplace and event-warms the refresh queue. `quoteResolver.resolveQuote` projects a stored offer into a `DeliveryQuote` (basePrice + deliveryInfo shipping → totalDelivered + confidence/expiry).
**Boundary:** Distinct from `productHydrator.js` (which fetches/parses Amazon PDPs into raw offers). Hydrator writes offers; resolver projects them into quotes; route serves them. Gated by `workerLifecycle` — emits `X-Hydration-Disabled` when workers are off.
**Mounted:** YES at `/api/quotes` (see `backend/src/server.js:30,231`).

---

## src/lib/experiments.ts

**Status:** CANONICAL  
**Owner responsibility:** A/B experiment flag management (client-side).  
**Related tests:** `src/lib/experiments.test.ts`

---

## src/types/product.ts

**Status:** CANONICAL  
**Owner responsibility:** TypeScript type definitions for products, marketplace prices, availability statuses, and data confidence levels. This is the authoritative type source for the frontend.  
**Notes:** `AMAZON_NOT_SOLD_SIGNALS`, `AMAZON_HARD_UNAVAILABLE_SIGNALS`, `AMAZON_NO_MALTA_SHIPPING_SIGNALS` are also defined here as const arrays for use in extraction/display logic.

---

## supabase/ (directory)

**Status:** LEGACY / UNKNOWN  
**Notes:** Supabase functions exist (`affiliate-url`, `check-alerts`, `price-resolver`, `sitemap`) and migrations exist, but the current production architecture uses Railway + MongoDB, not Supabase. These functions are likely from an earlier architecture that was replaced. Do not rely on or extend these without first confirming they are deployed.

---

## src/lib/productionFeaturesOverview.ts (DELETED)

**Status:** DEPRECATED  
**Notes:** Deleted in current working tree (appears in git status as `D`). Do not reference.


---

## src/pages/PrivacyPolicy.tsx

**What it does:** Renders the GDPR-compliant privacy policy at `/privacy`.

**Owns:** Disclosure of data collection, legal basis, sub-processors, retention, data-subject rights, cookies.

**Sub-processor list:** Railway, MongoDB Atlas, Vercel, Stripe, Sentry, Umami Cloud, Forward Email. **Must stay in sync with the running stack** (see INV-COMPLIANCE-001).

**Risk:** Listing a vendor not in use, or omitting one in use, is a GDPR Art. 28 violation. Update this file in any PR that adds or removes a third-party data processor.

---

## src/pages/TermsOfUse.tsx

**What it does:** Renders the Terms of Use at `/terms`. Governing law: Malta.

**Owns:** Service description, affiliate disclosure, liability limits, acceptable use, contact channel (`legal@prezzreali.mt`).

---

## src/pages/AffiliateDisclosure.tsx

**What it does:** Renders the Amazon EU Associates disclosure at `/affiliate-disclosure`.

**Why:** Required by the Amazon EU Associates Operating Agreement. The Footer also displays a one-line disclosure on every page; this is the long-form version.

---

## src/pages/About.tsx

**What it does:** About page at `/about` — short, opinionated explanation of what PrezzReali is and why it exists.

**Audience:** New users (trust signal), search engines.

---

## src/pages/AmazonMaltaShopping.tsx

**What it does:** SEO landing page at `/amazon-malta-shopping` targeting "amazon malta shopping" and related queries. Includes FAQ schema markup.

---

## vercel.json — SPA route allowlist

The block:

```json
{ "src": "^/(...|...|...)$", "dest": "/index.html" }
```

is the **explicit allowlist** of paths Vercel serves the SPA shell for. Routes not listed here fall through to the `status: 404` catch-all.

**Critical invariant (INV-SPA-ROUTE-001):** every `<Route>` in `src/App.tsx` (except the `*` fallback) must appear in this regex. When adding a route, update both files in the same PR.

The fallback `{ "src": "/(.*)", "status": 404, "dest": "/index.html" }` serves the SPA body with a 404 status — that means in-browser navigation works but SEO crawlers see a 404 and de-index.

---

## Vercel DNS — email forwarding records

PrezzReali's custom-domain email runs through Forward Email (free, open source). The DNS records live in Vercel DNS (Domains → `prezzreali.mt` → DNS Records):

| Type | Name | Value | Priority |
|---|---|---|---|
| MX | `@` | `mx1.forwardemail.net` | 10 |
| MX | `@` | `mx2.forwardemail.net` | 10 |
| TXT | `@` | `forward-email=saad.lamkadam@gmail.com` | — |
| TXT | `@` | `v=spf1 a mx include:spf.forwardemail.net -all` | — |

**INV-EMAIL-001:** if these records are removed or altered, `dpo@prezzreali.mt` and other published addresses silently fail — breaking GDPR data-subject request channels.
