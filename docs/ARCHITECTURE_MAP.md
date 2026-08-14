# Architecture Map

## Runtime Topology

```
User Browser
    │
    ▼
Vercel (Frontend)          ← prezzreali.mt
  Vite + React 18 SPA
  TypeScript
  React Router v6
  TanStack Query v5
  shadcn/ui + Tailwind
    │
    │ HTTPS API calls → /api/*
    ▼
Railway (Backend)          ← malta-price-compare-production.up.railway.app
  Node.js 20 + Express
  Port 5001 in dev
    │                   ─────────────┐
    │                                │
    ▼                                ▼
MongoDB Atlas                  Amazon.{de,it,fr,es}
  Primary data store         Scraped via HTTP (Malta egress proxy)
  All collections             No official API for scraping
```

## Runtime Boundaries

| Boundary | Rule |
|---|---|
| Frontend → Backend | `/api/*` only. Never reads MongoDB directly. |
| Backend → Amazon | Outbound via Malta-context guest sessions (`amazonSession.js`). Proxy required in production for correct geolocation. |
| Backend → MongoDB | All reads/writes go through `db/connection.js` → `getDatabase()`. No raw driver calls outside that module. |
| Search cache TTL | 1 hour. Versioned (SEARCH_CACHE_VERSION=4). Stale cache served on live-scrape failure (degraded mode). |
| Affiliate tags | Set via env vars per marketplace. Backend config (`config/affiliate.js`) refuses to start in production without all 4. |

## Request Lifecycle: Search

```
Browser
  │  GET /api/search?q=iphone
  ▼
search.js route
  │  validate q, limit, cursor, marketplace
  ├─ check search_cache (1hr TTL, version=4)
  │    └── HIT  → return cached, record metric
  ├─ check products collection (regex match)
  │    └── HIT  → return catalog, record metric
  ├─ live scrape → amazonSearch.js → 2 marketplaces (DE+IT)
  │    ├── group cards into products
  │    ├── persist shells → products collection (needsHydration: true)
  │    ├── enqueue hydration jobs → refresh_jobs
  │    └── write search_cache
  ├─ stale cache fallback (if scrape fails)
  └─ affiliate links fallback (no results at all)
```

## Request Lifecycle: Hydration

```
refresh_jobs (MongoDB collection)
  │
  ▼
refreshWorker.js (continuous loop)
  │  claimNext() → one job at a time per marketplace
  │  up to 2 concurrent per marketplace
  ▼
productHydrator.js
  │  fetch https://www.amazon.{de,it,fr,es}/dp/{asin}?tag=...
  │  Malta-context guest session (amazonSession.js)
  │  circuit breaker: recordMarketplaceFailure/Success
  ├─ extract basePrice, shippingPrice, deliveryEstimate
  ├─ detect: available / no_malta_shipping / hard_unavailable / not_sold_here
  └─ write → products.prices[] (upsert by asin + marketplace)
```

## Frontend Component Hierarchy (Compare Page)

```
Compare.tsx
  ├── Header
  ├── SearchBar
  ├── SearchFilters (desktop sidebar / mobile drawer)
  ├── [loading] CompareLoadingState
  ├── [degraded] DegradedBanner
  ├── CacheFreshnessChip
  ├── VerificationMeter
  ├── ProductCard[] (one per result)
  │     ├── MarketplaceBadge[] (one per price row)
  │     ├── AvailabilityIndicator
  │     ├── StaleClickGate (blocks click if data stale)
  │     └── CacheFreshnessChip
  ├── [empty] CompareEmptyStates / AmazonSearchFallback
  ├── Load More button
  └── Footer
```

## MongoDB Collections

| Collection | Purpose | Owned By |
|---|---|---|
| `products` | Primary catalog. Each document is one ASIN with embedded `prices[]` | routes/products.js, refreshWorker.js |
| `search_cache` | Cached search results keyed by lowercased query | routes/search.js |
| `refresh_jobs` | Hydration job queue | services/refreshQueue.js |
| `marketplace_offers` | Separate offer data (legacy split; may be partially unused) | workers/catalogCrawler.js |
| `delivery_quotes` | Delivery quote data | routes/quotes.js |
| `resolution_cache` | TruthFirstEngine per-(asin,marketplace) resolution cache | engines/truth-first-engine.js |
| `discovery_cache` | TruthFirstEngine discovery result cache | engines/truth-first-engine.js |
| `affiliate_configs` | Per-marketplace affiliate tag overrides (falls back to env vars) | routes/affiliate.js |
| `product_alerts` | User price-watch registrations | services/alerts.js |
| `search_misses` | Queries that returned zero results; drives catalog growth | routes/search.js |
| `hot_queries` | Curated + derived query list for search-refresh worker | services/hotQueries.js |
| `cron_runs` | Cron execution history for health check | cron/index.js |
| `analytics_events` | Client-side event log | routes/analytics.js |
| `data_quality_daily` | Daily rollup of clickthrough observations | services/dataQuality.js |
| `cache_metrics_hourly` | Cache hit/miss rollup | services/cacheMetrics.js |

## Data Source Trust Hierarchy

Highest trust → lowest trust:

1. `confirmed` — Amazon explicitly stated the value (parsed verbatim from product page with Malta-context session)
2. `cart-simulated` — Cart simulation produced the shipping cost
3. `inferred` — Derived from absence of contradicting signal (e.g., no shipping line → €0 shipping assumed)
4. `estimated` — Computed from related data or historical average
5. `marketplace-inferred` — Derived from confirmed sibling marketplace data
6. `weight-tariff-estimated` — Weight/category tariff model
7. `pa-api-only` — PA API data only, no page scrape
8. `crowdsourced-click` — User click-through evidence
9. `stale` — Past freshness budget
10. `checkout-only` — Amazon shows delivery date but hides postage until checkout (common for Malta, €60+ hidden)
11. `missing` — No source produced a value

**Critical rule (TRUTH_REGISTRY I9):** `totalPrice` is only set when `shippingPriceSource` is `confirmed` or `cart-simulated`. All other sources leave `totalPrice: null`.

## Deployment Infrastructure

| Component | Platform | Config File |
|---|---|---|
| Frontend | Vercel | `vercel.json`, `.vercel/project.json` |
| Backend | Railway | `backend/railway.toml` |
| Database | MongoDB Atlas | connection string via `MONGODB_URI` env var |
| CI/CD | GitHub Actions | `.github/workflows/` |

## Egress Proxy (Malta Context)

Amazon scraping must appear to come from Malta to get Malta-specific pricing and shipping availability. Configured in `backend/src/config/maltaEgress.js`. In production, requires either:
- `PROXY_HOST` + `PROXY_PORT` + optional `PROXY_USER`/`PROXY_PASS`
- Or `ALLOW_NON_MALTA_EGRESS=true` (warns on startup, produces inaccurate Malta shipping data)
- Or `ENABLE_SCRAPER=false` (disables all background scraping; only user-triggered rechecks work)

## Circuit Breaker (Per Marketplace)

`services/amazonSession.js` maintains per-marketplace failure counters. When a marketplace exceeds the failure threshold, it is "blocked" for a cool-down period. The refresh worker checks `isMarketplaceBlocked(marketplace)` before each hydration and skips blocked marketplaces. The canary cron check (`services/canaryCheck.js`) detects DOM changes that return HTTP 200 but garbled data.
