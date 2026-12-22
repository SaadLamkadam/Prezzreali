# Architecture

PrezzReali serves a static React 18 / TypeScript SPA backed by a single Vercel Serverless Function (`api/v1.js`) with zero paid database or always-on backend dependencies.

## API Contract

| Method | Path | Behavior |
|---|---|---|
| `GET` | `/api/health` | Serverless readiness payload |
| `GET` | `/api/stats` | Catalog counts and per-marketplace coverage (`DE`, `IT`, `FR`, `ES`) |
| `GET` | `/api/search` | Searches snapshot plus parallel live Amazon EU pages with 3.5s per-store timeout |
| `GET` | `/api/search/hot-queries` | Curated trending comparison queries |
| `GET` | `/api/search/suggestions` | Prefix-filtered search suggestions |
| `GET` | `/api/search/status` | Cache/hydration status envelope |
| `GET` | `/api/search/stream` | SSE completion event for polling compatibility |
| `GET` | `/api/products` | Filterable product list (`deals`, `featured`, `category`, `q`, `limit`) |
| `GET` | `/api/products/categories/tree` | Derived category counts |
| `GET` | `/api/products/:asin` | Product detail, `/marketplace-display`, `/related`, and `/price-history` |
| `GET` | `/api/affiliate/redirect` | Server-side `302` redirect appending `AMAZON_AFFILIATE_TAG_<MP>` when configured |
| `GET` | `/sitemap.xml` | Dynamic XML sitemap for canonical `https://prezzreali.mt` routes |

## Caching and Resilience

- Responses set `Cache-Control: s-maxage=60, stale-while-revalidate=300` at the Vercel edge.
- Warm serverless instances retain search results in an in-memory map for 5 minutes.
- If Amazon rate-limits or times out on a serverless IP, `/api/search` returns matching snapshot records and direct marketplace links (`mode: "catalog"`) rather than failing with 5xx.

## Security Headers

Configured in `vercel.json`: strict `Content-Security-Policy`, `Strict-Transport-Security`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy`. The Vite dev server also enforces a sensitive-path deny-list mirroring production.

## Key Engineering Decisions and Trade-Offs

- **Zero-DB serverless vs always-on Express/Mongo:** Replaced idle backend hosting cost with Vercel Edge `s-maxage=60, stale-while-revalidate=300`, warm-instance LRU caching, and a verified 4-store BuyBox snapshot fallback.
- **BuyBox-only extraction plus `0.55x` to `1.85x` median filter:** Prevents cheap accessory carousels on a flagship product page from distorting cross-country price comparisons.
- **Multilingual condition classification:** Prevents `Ricondizionato` (IT), `Reconditionne` (FR), `Reacondicionado` (ES), and `Generaluberholt` (DE) refurbished listings from impersonating brand-new stock.
- **3.5s `AbortController` per store with graceful degradation:** Never blocks the shopper or returns `5xx` when an EU marketplace rate-limits a serverless IP.
