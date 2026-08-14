# Agent Context

Compressed startup context for agent sessions. Load this file at the start of any autonomous agent task on this codebase. It replaces the need to re-read all architecture files from scratch.

---

## Project Identity

**Name:** PrezzReali (malta-price-compare)  
**Product:** Amazon EU price comparison for Malta buyers. Shows verified Malta delivery prices across DE, IT, FR, ES marketplaces.  
**Core promise:** "The cheapest price you see includes Malta shipping, or it says it doesn't."  
**Stack:** React/Vite (Vercel) + Node.js/Express (Railway) + MongoDB Atlas

---

## Stack at a Glance

| Layer | Technology | Deployed On |
|---|---|---|
| Frontend | React 18, Vite, TanStack Query, Tailwind | Vercel |
| Backend | Node.js 20, Express 4 | Railway |
| Database | MongoDB Atlas | Atlas (cloud) |
| Workers | refreshWorker, searchRefreshWorker, catalog/alert cron | Railway (same process, explicit flags) |
| Cron | node-cron inside server.js | Railway (same process) |
| Scraping | Amazon product pages + search pages, Malta-proxied | Railway egress via proxy |
| CDN/Assets | Vercel Edge | Vercel |

**Local dev:** Backend on port 5001. Frontend on Vite dev server port 3001. Vite proxies `/api` to `localhost:5001`. Workers are off unless explicitly enabled.

---

## Repository Layout

```
malta-price-compare/
├── backend/src/
│   ├── server.js           ← Express entry, startup sequence, rate limiter
│   ├── routes/             ← search.js, products.js, affiliate.js, health.js ...
│   ├── engines/            ← truth-first-engine.js, product-resolver.js
│   ├── workers/            ← refreshWorker.js, searchRefreshWorker.js, catalogCrawler.js
│   ├── services/           ← productHydrator.js, amazonSearch.js, amazonSession.js, ...
│   ├── cron/               ← index.js (all schedules), cronHealthCheck.js
│   ├── config/             ← affiliate.js, maltaEgress.js
│   └── db/                 ← connection.js, getCollection.js
├── src/
│   ├── App.tsx             ← all frontend routes (lazy-loaded)
│   ├── pages/              ← Compare.tsx, Index.tsx, ProductDetail.tsx ...
│   ├── components/         ← ProductCard, SearchBar, SearchFilters, compare/*
│   ├── hooks/              ← useProducts, useHydrationStream, useHydrationTimeout ...
│   ├── lib/                ← searchScoring.ts, maltaShippingRestrictions.ts ...
│   └── types/product.ts   ← all shared TypeScript interfaces
├── docs/                   ← this directory (developer registry)
├── e2e/                    ← Playwright tests
└── supabase/               ← LEGACY, unreachable — see KNOWN_GAPS G3
```

---

## Search Pipeline (read this first for any search-related task)

```
User query
  → GET /api/search?q=...
    → validateQuery (rejects HTML, emoji-only, <2 chars, >200 chars)
    → search_cache lookup (1hr TTL, version=4, key: query+marketplaces+sort)
      HIT → return cached, check freshness, enqueue hydration for stale rows
      MISS →
        → normalizeForSearch (queryNormalizer.js): normalize + tokenize + synonym expand + intent classify
        → buildCatalogTokenQuery: token-AND + synonym-OR MongoDB filter (replaces phrase regex)
          isTitleCompatibleWithIntent: filters type-incompatible results (e.g. phones for TV intent)
          HIT → rank + return, enqueue hydration
          MISS →
            → live Amazon scrape (DE + IT default, Malta filter p_85:430580031 always applied)
              → amazonSearch.js → returns {cards, maltaFilterApplied:true, candidateCountBeforeFilter}
              → upsert to products collection
              → enqueue hydration
            → if scrape fails: stale cache fallback → affiliate links fallback
    → normalizeProductForResponse (applies I9: no totalPrice for estimated shipping)
    → rankProducts (tier 0: confirmed shipping wins, tier 1: pending)
    → pageProducts (cursor pagination, limit 20 default)
    → return JSON
```

**Key files:**
- `backend/src/routes/search.js` (~1730 lines). Read lines 296–350 first for I9 enforcement.
- `backend/src/utils/queryNormalizer.js` — synonym expansion + intent classification + catalog query builder. Central module; used by search route, debug route, and (via TS counterpart) frontend catalog fallback.
- `src/lib/queryNormalizer.ts` — frontend counterpart (intent classification + title compatibility only).

---

## Hydration Pipeline

```
Enqueue (search route, rehydrate endpoint, cron)
  → refreshQueue.enqueue(asin, marketplace, priority)
    → refresh_jobs collection (upsert, idempotent)
    → priority: CRITICAL=200, HIGH=100, NORMAL=50, LOW=10
    → starvation boost: NORMAL→HIGH after 30s in queue

Drain (refreshWorker.js, starts only when `REFRESH_WORKER_ENABLED=true`)
  → max 2 concurrent per marketplace
  → shouldSkipAsFresh: skip if lastChecked < 15min ago
  → productHydrator.hydrate(asin, marketplace)
    → fetches Amazon product page via Malta proxy
    → parses: basePrice, shippingPrice, availability, title, images
    → shippingPriceSource: 'confirmed' | 'cart-simulated' | 'estimated' | 'missing'
    → writes to products.prices[] array
  → classifyErrorReason: captcha → 5min backoff, else 30s
  → max 5 retries
```

**Key files:**
- `backend/src/workers/refreshWorker.js` — worker loop
- `backend/src/services/productHydrator.js` — extraction
- `backend/src/services/refreshQueue.js` — queue operations

---

## Critical Invariants (never violate)

| ID | Rule | File |
|---|---|---|
| I4 | `totalPrice` is null unless shippingPriceSource is 'confirmed' or 'cart-simulated' | search.js:306 |
| I5 | `hard_unavailable` products have null basePrice, shippingPrice, totalPrice | product-resolver.js |
| I6 | Honeypot products excluded from all public listings | products.js:189 |
| I7 | Affiliate URLs only on purchasable rows | search.js:337 |
| I8 | Query validated before any scrape or DB query | search.js:150 |
| I9 | Mock data in TruthFirstEngine has NO production guard (current gap) | truth-first-engine.js:562 |

Full list in `docs/INVARIANTS.md`.

---

## Key Data Shapes

### Product (MongoDB `products` collection)
```js
{
  asin: "B0D5L3NQJX",
  title: "Samsung Galaxy S24",
  _honeypot: false,           // honeypots excluded from public
  prices: [                   // one entry per marketplace per hydration
    {
      marketplace: "DE",
      basePrice: 799.00,
      shippingPrice: 0.00,
      totalPrice: 799.00,     // null if shippingPriceSource is not confirmed
      shippingPriceSource: "confirmed",
      availabilityStatus: "available",
      lastChecked: ISODate,
      freshnessScore: "fresh"
    }
  ]
}
```

### MarketplacePrice (frontend TypeScript, `src/types/product.ts`)
- `availabilityStatus`: `"available" | "restricted" | "no_malta_shipping" | "hard_unavailable" | "not_sold_here"`
- `shippingPriceSource`: `"confirmed" | "cart-simulated" | "inferred" | "estimated" | "checkout-only" | "missing" | "stale" | "marketplace-inferred" | "weight-tariff-estimated" | "crowdsourced-click"`
- `freshnessScore`: `"fresh" | "ok" | "stale" | "expired"` (computed at response time, <30min=fresh, <90min=ok, <180min=stale, ≥180min=expired)

---

## Ranking Logic (never bypass)

1. `productTier(product)` — tier 0 if any marketplace has confirmed totalPrice, tier 1 if pending, tier 2 if no prices
2. Tier 0 always beats tier 1. Within a tier, rank by cheapest confirmed `totalPrice`.
3. `relevanceScore` penalizes accessories (-0.3), refurbs (-0.2).
4. Frontend secondary pass in `src/lib/searchScoring.ts` must not contradict backend ranking for unfiltered case.

**File:** `backend/src/routes/search.js:600–766`

---

## MongoDB Collections

| Collection | Purpose | Key Indexes |
|---|---|---|
| `products` | Product catalog with prices | asin (unique), marketplace+asin |
| `refresh_jobs` | Hydration job queue | status+priority, asin+marketplace |
| `search_cache` | Search result cache (1hr TTL) | query+version, expiresAt (TTL index) |
| `search_misses` | Queries with zero results | query, createdAt |
| `cron_runs` | Cron execution log | cronName, finishedAt |
| `affiliate_configs` | Affiliate tag configuration | marketplace |
| `delivery_cache` | Malta shipping cost cache | asin+marketplace |
| `analytics` | User interaction events | sessionId, createdAt |

---

## Environment Variables (required in production)

| Var | Required | Default | Purpose |
|---|---|---|---|
| `MONGODB_URI` | YES | — | Atlas connection string |
| `ADMIN_SECRET` | YES | — | Admin API auth |
| `AMAZON_AFFILIATE_TAG_DE` | YES | — | Amazon.de tag |
| `AMAZON_AFFILIATE_TAG_IT` | YES | — | Amazon.it tag |
| `AMAZON_AFFILIATE_TAG_FR` | YES | — | Amazon.fr tag |
| `AMAZON_AFFILIATE_TAG_ES` | YES | — | Amazon.es tag |
| `PROXY_HOST` | YES (prod) | — | Malta egress proxy host |
| `PROXY_PORT` | YES (prod) | — | Malta egress proxy port |
| `PROXY_USERNAME` | YES (prod) | — | Malta egress proxy auth |
| `PROXY_PASSWORD` | YES (prod) | — | Malta egress proxy auth |
| `ALLOW_NON_MALTA_EGRESS` | NO | false | Set `true` for local dev |
| `SKIP_DB` | NO | false | Set `true` for unit tests |
| `SCRAPER_ENABLED` | NO | true | Canonical scraper gate. Set `false` to disable live scrapes and worker startup. |
| `ENABLE_SCRAPER` | NO | true | Legacy equivalent; prefer `SCRAPER_ENABLED`. |
| `REFRESH_WORKER_ENABLED` | NO | false | Starts refreshWorker only when explicitly true. |
| `CATALOG_CRAWLER_ENABLED` | NO | false | Enables catalog crawler cron work only when explicitly true. |
| `PRICE_ALERTS_ENABLED` | NO | false | Enables alert cron only when explicitly true. |
| `DUMP_HYDRATION_FAILURES` | NO | false | Capture HTML on hydration failure |

---

## Cron Schedule Summary

| Frequency | Job | Time (UTC) |
|---|---|---|
| Every 5min | Metrics flush | — |
| Every 30min | Hot-lane price refresh | — |
| Hourly staggered | Full marketplace sweep | DE@:00, ES@:15, FR@:30, IT@:45 |
| Daily 01:00 | Stale product refresh | — |
| Daily 02:30 | Failed job reclaim | — |
| Daily 03:00 | Search miss catalog build | — |
| Daily 04:00 | Catalog crawl | — |
| Every 6h staggered | Canary check per marketplace | DE@6h, IT@6h+90min, FR@6h+3h, ES@6h+4.5h |
| Weekly Sunday 04:00 | Hot query derivation | — |

---

## Known Gaps (critical for autonomous agents)

**P0 (must not ignore):**
- `TruthFirstEngine._getMockDiscoveryCandidates` (truth-first-engine.js:562) has no production guard. Fake ASINs can appear in results if _discoverMarketplaceCandidates returns empty.
- Exchange rates in product-resolver.js are hardcoded (GBP=1.21, USD=0.92). Will drift.

**P1 (significant):**
- `supabase/functions/` is LEGACY. Do not deploy or call these.
- Catalog crawler has unit coverage; keep future crawler changes covered in
  `backend/src/workers/catalogCrawler.test.js`.
- `src/lib/discoveryEngine.ts` relationship to backend engine is unclear. Do not assume it mirrors the backend.

Full list in `docs/KNOWN_GAPS.md`.

---

## Testing Quick Reference

```bash
# Backend
cd backend && npm test

# Frontend
pnpm test --run

# E2E (requires running app)
pnpm exec playwright test

# Type check
pnpm exec tsc --noEmit

# Lint
pnpm exec eslint src
```

**Invariant tests are P0.** If any of these fail, stop and fix before proceeding:
- `backend/src/engines/product-resolver.invariants.test.js`
- `src/pages/Compare.invariants.test.tsx`
- `src/lib/discoveryEngine.invariants.test.ts`
- `src/lib/refreshPolicy.invariants.test.ts`

---

## Files to Read First for Common Tasks

| Task | Files |
|---|---|
| Add/change ranking logic | `backend/src/routes/search.js:600–766`, `src/lib/searchScoring.ts` |
| Add a marketplace | `docs/IMPLEMENTATION_GUIDE.md` Recipe 1 |
| Debug prices missing | `backend/src/services/productHydrator.js`, `backend/src/routes/search.js:296–350` |
| Debug hydration stuck | `backend/src/workers/refreshWorker.js`, `backend/src/services/amazonSession.js` |
| Change what's shown in search results | `backend/src/routes/search.js:normalizeProductForResponse`, `src/components/ProductCard.tsx` |
| Add a new analytics event | `src/lib/analyticsTracker.ts`, `backend/src/routes/analytics.js` |
| Debug affiliate links | `backend/src/config/affiliate.js`, `backend/src/routes/search.js:337` |
| Debug canary failure | `backend/src/services/canaryCheck.js`, `backend/src/scripts/check-baselines.js` |

---

## Backend Startup Architecture (Phase 1–4 fix, 2026-05-08)

The backend startup sequence was fixed so that `app.listen()` now precedes DB and worker bring-up. Key changes:

- `app.listen()` binds to port 5001 before any DB or worker initialization, so the process is immediately reachable.
- `connectDatabaseWithTimeout` enforces an 8-second ceiling on MongoDB Atlas connection attempts; a timeout does not crash the process.
- `/health` returns HTTP 200 with an `{ db: 'down' }` payload when MongoDB is unreachable, rather than hanging or returning 500.
- Disabled workers (REFRESH_WORKER_ENABLED=false, CATALOG_CRAWLER_ENABLED=false, etc.) log exactly one "disabled" message on startup and produce no further output.
- Public rehydrate and ingest routes return HTTP 503 when their respective worker flags are off, rather than silently failing or triggering crawl work.
- Dry-run CLI entrypoints exist: `catalog:bootstrap:dry`, `delivery:hydrate:dry`, `worker:status`.

Enforced by INV-WORKER-003 in `docs/INVARIANTS.md`.

---

## Do Not

- Do not hardcode affiliate tags. They come from env vars via `backend/src/config/affiliate.js`.
- Do not call `supabase/functions/` — they are orphaned.
- Do not set `totalPrice` for estimated shipping — TRUTH_REGISTRY I9.
- Do not surface `hard_unavailable` products with non-null prices.
- Do not add NL or other marketplaces to `scrapeMarketplaces` default without confirming quality.
- Do not increment `SEARCH_CACHE_VERSION` without knowing it causes a scrape spike.
- Do not trust `src/lib/discoveryEngine.ts` as a mirror of the backend engine.
- Do not skip the Malta egress proxy in production.

---

## Motion Design Rules (I11)

- All animation durations must reference CSS custom properties from `src/index.css`: `--motion-fast` (120ms), `--motion-base` (200ms), `--motion-slow` (280ms). Do not hard-code durations.
- Progress bars must use `transform: scaleX(n)` + `origin-left`, never `width: n%`.
- `animate-pulse` on skeleton rows must be absent when `verificationTimedOut` is true.
- `@media (prefers-reduced-motion: reduce)` in `src/index.css` collapses all transitions to 0.01ms. Every animation must be covered by this block.
- New animations: use `opacity` and `transform` only. Never animate `width`, `height`, `top`, `left`, `box-shadow`, or layout-bound properties.
- Full motion spec: `docs/UX_FLOW_REGISTRY.md#motion-design-system`.
