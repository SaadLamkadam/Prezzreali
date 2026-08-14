# Route Registry

All frontend routes and backend API endpoints. Status reflects what was observed in code — not claimed.

---

## Frontend Routes (React Router)

All routes defined in `src/App.tsx`. All heavy routes are lazy-loaded.

| Path | Component | Purpose | Status |
|---|---|---|---|
| `/` | `src/pages/Index.tsx` | Landing page with featured deals and search entry | CANONICAL |
| `/compare` | `src/pages/Compare.tsx` | Main search and price comparison page | CANONICAL |
| `/product/:asin` | `src/pages/Product.tsx` | Product decision page for one ASIN, with DE/IT/FR/ES delivered-price rows | CANONICAL |
| `/how-it-works` | `src/pages/HowItWorks.tsx` | Explainer page | CANONICAL |
| `/about/data-quality` | `src/pages/DataQuality.tsx` | Public data quality dashboard | CANONICAL |
| `/amazon-delivery-malta` | `src/pages/AmazonDeliveryMalta.tsx` | SEO landing page | CANONICAL |
| `/amazon-cheapest-malta` | `src/pages/AmazonCheapestMalta.tsx` | SEO landing page | CANONICAL |
| `/donate` | `src/pages/Donate.tsx` | Stripe donation flow | CANONICAL |
| `/contact` | `src/pages/Contact.tsx` | Contact form | CANONICAL |
| `/admin-login` | `src/pages/AdminLogin.tsx` | Admin authentication | CANONICAL |
| `/admin-prezzreali` | `src/pages/Admin.tsx` | Admin product catalog management | CANONICAL |
| `/about` | `src/pages/About.tsx` | About page (trust + SEO) | CANONICAL |
| `/amazon-malta-shopping` | `src/pages/AmazonMaltaShopping.tsx` | SEO landing page for "amazon malta shopping" intent, includes FAQ schema | CANONICAL |
| `/privacy` | `src/pages/PrivacyPolicy.tsx` | GDPR privacy policy (linked from Footer) | CANONICAL — legal |
| `/terms` | `src/pages/TermsOfUse.tsx` | Terms of Use (linked from Footer) | CANONICAL — legal |
| `/affiliate-disclosure` | `src/pages/AffiliateDisclosure.tsx` | Amazon EU Associates disclosure (required by Operating Agreement) | CANONICAL — legal |
| `*` | `src/pages/NotFound.tsx` | 404 fallback | CANONICAL |

**SPA route allowlist:** every non-fallback route above must also appear in `vercel.json`'s allowlist regex after `{ "handle": "filesystem" }`. See INV-SPA-ROUTE-001.

---

## Backend API Endpoints

All routes mounted in `backend/src/server.js`.

### Health

| Method | Path | File | Auth | Purpose | Rate Limit |
|---|---|---|---|---|---|
| GET | `/health` | `routes/health.js` | None | Service health: `{ status, uptime, workerMode, commitHash, db, ... }`. Always returns 200 (DB status in body). Use `/health/ready` for readiness. | None (skipped by global limiter) |
| GET | `/api/health` | `routes/health.js` | None | Same as above, aliased | None |
| GET | `/api/health/reverification` | `routes/health.js` | None | Phase 2 reverification queue snapshot: `{ pending, oldestAgeMinutes, lastSweepAt, lastSweepStatus, lastSweepEnqueuedCount }` | None |

**Response shape:**
```json
{ "status": "ok", "db": "connected", "timestamp": "..." }
```

---

### Search

| Method | Path | File | Auth | Purpose | Rate Limit |
|---|---|---|---|---|---|
| GET | `/api/search` | `routes/search.js` | None | Main search pipeline (cache → catalog → scrape → fallback) | 20/min/IP + 60/min + 600/15min |
| GET | `/api/search/expand` | `routes/search.js` | None | Pagination / lazy next-page scrape | 20/min/IP |
| GET | `/api/search/suggestions` | `routes/search.js` | None | Autocomplete suggestions | 20/min/IP |
| GET | `/api/search/status` | `routes/search.js` | None | Lightweight hydration-state polling | 20/min/IP |
| GET | `/api/search/stream` | `routes/search.js` | None | SSE stream for real-time hydration updates | 20/min/IP |

**Query params for `/api/search`:**
- `q` (required): 2–200 chars, no HTML/control chars, must contain at least one letter/digit
- `limit` (optional): 1–50, default 6
- `cursor` (optional): `"<offset>"` or `"<offset>:next"`
- `marketplace` (optional): comma-separated DE/IT/FR/ES

**Response shape:**
```json
{
  "mode": "scraped-cached | scraped-live | catalog | amazon-search",
  "query": "...",
  "products": [...],
  "pagination": { "hasMore": true, "nextCursor": "6:next", "totalCandidates": 24, "hydratedCount": 12, "pendingCount": 12 },
  "scrapedMarketplaces": ["DE", "IT"],
  "blockedMarketplaces": [],
  "failedMarketplaces": [],
  "marketplaceLinks": [...],
  "cachedAt": "ISO8601",
  "cacheAgeSeconds": 120,
  "degraded": false
}
```

---

### Products

| Method | Path | File | Auth | Purpose | Rate Limit |
|---|---|---|---|---|---|
| GET | `/api/products` | `routes/products.js` | None | List products (featured/category/search/deals filter) | 60/min + 600/15min |
| GET | `/api/products/:asin` | `routes/products.js` | None | Single product by ASIN | 60/min + 600/15min |
| POST | `/api/products` | `routes/products.js` | Admin | Create product | — |
| PUT | `/api/products/:asin` | `routes/products.js` | Admin | Update product | — |
| DELETE | `/api/products/:asin` | `routes/products.js` | Admin | Delete product | — |
| POST | `/api/products/ingest` | `routes/products.js` | None | Submit Amazon URL/ASIN for catalog addition | 20/min/IP |
| POST | `/api/products/:asin/rehydrate` | `routes/products.js` | None | User-triggered re-check for one or all marketplaces | 10/min/IP |

**`/api/products` query params:**
- `featured=true`: featured products only
- `deliverable=true`: confirmed Malta delivery only
- `deals=true`: deal-scored sort + confirmed Malta delivery filter
- `category=Electronics|Gaming|Beauty|Home`: filter by category
- `q=<string>`: title/ASIN regex search
- `limit=<1-100>`: default 50

**Product decision flow:**
- Homepage `CompactOfferCard` CTA routes to `/product/:asin`.
- `/compare?q=<valid ASIN>` and pasted Amazon product URLs redirect to `/product/:asin`.
- `/product/:asin` fetches `/api/products/:asin` and renders one row each for Amazon.de, Amazon.it, Amazon.fr, and Amazon.es.
- Missing catalog ASINs render a product-specific “not in our catalog yet” state, not a generic compare “0 matches” state.

---

### Quotes

| Method | Path | File | Auth | Purpose |
|---|---|---|---|---|
| GET | `/api/quotes` | `routes/quotes.js` | None | Delivery quotes for products |
| POST | `/api/quotes` | `routes/quotes.js` | None | Request fresh delivery quote |

---

### Scraper / Discovery

| Method | Path | File | Auth | Purpose |
|---|---|---|---|---|
| POST | `/api/discover` | `routes/scraper.js` | None? | Trigger TruthFirstEngine discovery pipeline |
| GET | `/api/discover/cache-stats` | `routes/scraper.js` | None | Cache statistics |
| POST | `/api/scraper/trigger` | `routes/scraper.js` | `x-scrape-secret` header | Operator: trigger `buildCatalog()` (gated by `SCRAPER_ENABLED`) |
| POST | `/api/scraper/enqueue-pending` | `routes/scraper.js` | `x-scrape-secret` header | Operator: bulk-enqueue hydrate jobs for products with `needsHydration:true` or `lastChecked:null` (cap 500/call, idempotent) |

---

### Affiliate

| Method | Path | File | Auth | Purpose |
|---|---|---|---|---|
| GET | `/api/affiliate` | `routes/affiliate.js` | None | List affiliate config |
| POST | `/api/affiliate` | `routes/affiliate.js` | Admin | Create/update affiliate config |
| GET | `/api/affiliate/redirect` | `routes/affiliate.js` | None | Tracked affiliate redirect |

---

### Analytics

| Method | Path | File | Auth | Purpose | Rate Limit |
|---|---|---|---|---|---|
| POST | `/api/analytics` | `routes/analytics.js` | None | Log single event | 1000/min (batch path) |
| POST | `/api/analytics/batch` | `routes/analytics.js` | None | Batch event upload | 1000/min |
| GET | `/api/analytics/metrics` | `routes/analytics.js` | None | Funnel metrics |  |

---

### Auth

| Method | Path | File | Auth | Purpose |
|---|---|---|---|---|
| POST | `/api/auth/login` | `routes/auth.js` | None | Admin login |
| POST | `/api/auth/logout` | `routes/auth.js` | Admin | Admin logout |
| GET | `/api/auth/me` | `routes/auth.js` | Admin | Current admin session |

---

### Alerts

| Method | Path | File | Auth | Purpose |
|---|---|---|---|---|
| POST | `/api/alerts` | `routes/alerts.js` | None | Register price alert |
| GET | `/api/alerts/unsubscribe` | `routes/alerts.js` | Token | Unsubscribe from alert |

---

### Stats

| Method | Path | File | Auth | Purpose |
|---|---|---|---|---|
| GET | `/api/stats` | `routes/stats.js` | None | Public stats: catalog size, freshness, last refresh |

---

### Data Quality

| Method | Path | File | Auth | Purpose |
|---|---|---|---|---|
| GET | `/api/data-quality` | `routes/dataQualityPublic.js` | None | 30-day rolling data quality rollup |

**Related tests:** `routes/dataQualityPublic.test.js`

---

### Admin (Telemetry + Catalog)

| Method | Path | File | Auth | Purpose |
|---|---|---|---|---|
| GET | `/api/admin/telemetry` | `routes/telemetry.js` | Admin | Cache hit rate, age distribution, worker success rate |
| GET/POST/DELETE | `/api/admin/catalog` | `routes/adminCatalog.js` | Admin | Admin catalog management |

---

### Destinations

| Method | Path | File | Auth | Purpose |
|---|---|---|---|---|
| GET/POST | `/api/destinations` | `routes/destinations.js` | Admin | Malta destination profiles |

---

### Donate

| Method | Path | File | Auth | Purpose |
|---|---|---|---|---|
| POST | `/api/donate` | `routes/donate.js` | None | Stripe donation charge |

---

### Contact

| Method | Path | File | Auth | Purpose |
|---|---|---|---|---|
| POST | `/api/contact` | `routes/contact.js` | None | Contact form submission |

---

### SEO / Sitemap

| Method | Path | File | Auth | Purpose |
|---|---|---|---|---|
| GET | `/sitemap.xml` | `routes/sitemap.js` | None | Generated sitemap |
| GET | `/robots.txt` | `routes/sitemap.js` | None | Robots file |
| GET | `/{seo-landing-slugs}` | `routes/seoLandingPages.js` | None | Programmatic long-tail SEO pages |

**Related tests:** `routes/seoLandingPages.test.js`

---

## Rate Limiting Summary

| Tier | Window | Max (prod) | Applied To |
|---|---|---|---|
| Global | 1 min | 120/IP | All routes except `/health` |
| Data (per-minute) | 1 min | 60/IP | `/api/discover`, `/api/products`, `/api/quotes`, `/api/search` |
| Data (sustained) | 15 min | 600/IP | Same as above |
| Analytics | 1 min | 1000 | `/api/analytics` (batch path only) |
| Rehydrate | 1 min | 10/IP | `/api/products/:asin/rehydrate` |
| Ingest | 1 min | 20/IP | `/api/products/ingest` |
| Search per-route | 1 min | 20/IP | `/api/search`, `/api/search/expand`, `/api/search/suggestions` |
