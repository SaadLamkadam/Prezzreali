# Releases

## PrezzReali v1

- **Commit:** `8f53095` (`fix(backend): restore Railway root-context Dockerfile paths`)
- **Date:** 2026-05-09
- **Status:** PRODUCTION VERIFIED

### Frontend

- Vercel project: `saad-lamkadams-projects/malta-price-compare` (`prj_bSoCEnnJnC9EctORCVX06dKfg50I`)
- Production deployment: `dpl_GGRYe877hK76GPsCcDB5A2FynJox`
- Production alias: `https://prezzreali.mt`
- Source build commit: `113c835` (frontend release-copy and JSON-LD fixes)

### Backend

- Railway project: `PrezzReali_Backend`
- Service: `malta-price-compare`
- Environment: `production`
- Deploy id: `1ddba3f5-3868-430b-a17b-8199e91f31c0`
- Source build commit: `8f53095`

### Verified production endpoints

| Endpoint | Result |
| --- | --- |
| `GET /` | 200 — homepage shell, v1 copy contract holds (forbidden phrases absent in shipped JS bundle, new phrases present). |
| `GET /api/health` | 200 — new shape with `workerMode`, `snapshotIndexStatus`, `db.ok=true`, `marketplaceBreakers={}`. |
| `GET /api/products/B0B71F9LG9` | 200 — DB-backed product with IT/DE/FR/ES marketplace rows. |
| `GET /api/products?limit=3` | 200 — listing returns real catalog data. |
| `GET /api/search?q=iphone` | 200 — `mode: "catalog"` with product results. |
| `GET /product/B0B71F9LG9` | 200 SPA shell — browser render not curl-verifiable. |
| `GET /compare?q=B0B71F9LG9` | 200 SPA shell — client-side redirect to `/product/...`. |

### Production policy

- Workers OFF in runtime: `scraperEnabled`, `refreshWorkerEnabled`, `catalogCrawlerEnabled`, `priceAlertsEnabled`, `searchRefreshEnabled` all false (via Railway env vars + new container picked them up).
- No user-triggered scraping.
- No live hydration.
- No daily refresh.
- No IT/ES broad hydration.
- Public v1 serves DB-backed catalog/product data only.

### Accepted v1 gaps

- **G18** — GitHub Actions ghost workflow unresolved; no autodeploy; manual `railway up` / `vercel deploy --prod` is the deploy path.
- **staging.prezzreali.mt** — returns 404; develop-branch preview mapping not configured.
- **G17** — oversized logo PNGs not yet compressed.
- **G10** — no axe automated accessibility tests.
- **G15** — no Lighthouse / Core Web Vitals gate.
- **Daily hydration** — disabled.
- **IT/ES live hydration** — not proven.
- **CONFIRMED_TOTAL live hydration** — not proven (Malta egress/session not configured).
- **`backend/railway.toml`** — dead config left in place; root `/railway.toml` is the active one. Single-purpose-commit rule kept it out of the v1 fix.

### Release-blocking copy contract

All forbidden phrases verified absent in shipped JS bundle: "Find Cheapest Price", "live prices", "real shipping included", "The real price of Amazon", "Malta gets overcharged", "cheapest in seconds", "Buy directly from the cheapest".

New phrases verified present: "See offers below", "Open the marketplace…", "Delivery shown when verified", "Recently checked offers".
