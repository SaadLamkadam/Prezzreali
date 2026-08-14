# Ops Runbook

Operational reference for keeping PrezzReali v1 healthy in production. Use alongside `docs/PRODUCTION_SMOKE_CHECKLIST.md`.

## Surfaces

| Surface | Provider | What lives there |
| --- | --- | --- |
| `https://prezzreali.mt/` | Vercel (`saad-lamkadams-projects/malta-price-compare`) | React/Vite SPA frontend |
| `https://prezzreali.mt/api/*` | Vercel rewrite → Railway | Express backend on Railway |
| Railway service `malta-price-compare` | Railway (`PrezzReali_Backend`) | Node 22, Express, MongoDB Atlas client |
| Railway service `MongoDB` | Railway | Internal Mongo (production data lives in Atlas; see `MONGODB_URI`) |

## Check frontend deployment (Vercel)

```bash
vercel ls --scope saad-lamkadams-projects | head
```

Confirm `prezzreali.mt` aliases the most recent successful deployment. Inspect a specific deployment:

```bash
vercel inspect <deployment-url> --scope saad-lamkadams-projects
```

`.vercel/project.json` must contain `prj_bSoCEnnJnC9EctORCVX06dKfg50I` — if it does not, **do not** run `vercel link` blindly; pass `--scope saad-lamkadams-projects --project prj_bSoCEnnJnC9EctORCVX06dKfg50I` so a duplicate project is not created.

## Check backend deployment (Railway)

```bash
railway status
railway deployment list | head
railway logs            # runtime
railway logs --build    # latest build
```

Healthy state:
- `railway status` shows `Project: PrezzReali_Backend`, `Service: malta-price-compare`, `Environment: production`.
- Latest deployment is `SUCCESS` and recent.
- Runtime logs show normal request lines, no `Refresh worker tick threw …` loop.

## Check `/api/health`

```bash
curl -s https://prezzreali.mt/api/health | python3 -m json.tool
```

Reference values for v1:

```json
{
  "status": "healthy",
  "db": {"ok": true},
  "workerMode": {
    "scraperEnabled": false,
    "refreshWorkerEnabled": false,
    "catalogCrawlerEnabled": false,
    "priceAlertsEnabled": false,
    "searchRefreshEnabled": false,
    "cronDisabled": false
  },
  "snapshotIndexStatus": {"state": "pending"},
  "marketplaceBreakers": {},
  "marketplaceRanking": []
}
```

## Verify worker flags in Railway

```bash
railway variables --kv | grep -E "^(SCRAPER_ENABLED|REFRESH_WORKER_ENABLED|SEARCH_REFRESH_WORKER_ENABLED|CATALOG_CRAWLER_ENABLED|PRICE_ALERTS_ENABLED|ENABLE_SCRAPER)="
```

All six must be `false` for v1.

## Verify product API

```bash
curl -s https://prezzreali.mt/api/products/B0B71F9LG9 | python3 -m json.tool | head -40
```

Pick the ASIN from the live homepage if `B0B71F9LG9` is no longer featured.

## Symptom → action

### `/api/products/<asin>` returns 404 for a homepage-linked ASIN

1. Check the ASIN actually exists: `curl https://prezzreali.mt/api/products?limit=10` and look for it.
2. Check `/api/health.db.ok=true`. If `false`, MongoDB connectivity is the issue.
3. Check Railway logs for `Mongo` connection errors.
4. If the homepage shows the ASIN but the API does not, the homepage is reading a stale Vercel cache or a different data source — file an incident, do not patch live.

### `/api/health` lacks `workerMode` or `snapshotIndexStatus`

The runtime is the **old** May-4-or-earlier image. The active container is not on the v1 backend.

1. `railway deployment list` — is the latest deployment SUCCESS?
2. If not, see "Old image / failed deploy" below.
3. If yes but the response shape is still old, the container has not cut over yet — wait, then re-probe.

### Old image / failed deploy

1. `railway logs --build <id>` for the failed deployment.
2. If the build failed because `Cannot find module '/app/src/server.js'`, the regression is `backend/Dockerfile` — confirm the COPY paths read `COPY backend/package*.json ./` and `COPY backend/src ./src`.
3. Do **not** force redeploy of the old SUCCESS image as the v1 backend (it lacks the new health shape and product routes).
4. Fix the root cause in source, push to `main`, then `railway up`.

### Refresh worker thrashing in logs (`isMarketplaceBlocked is not defined`)

This is the May-4 image bug. If it appears, the live container has rolled back. Confirm:
- `/api/health.workerMode.refreshWorkerEnabled` → if `true`, env vars regressed.
- `railway deployment list` → confirm latest is SUCCESS and recent.

### Spurious project appears under the Vercel team

`vercel deploy` from inside `backend/` will auto-detect Express and create a new Vercel project. Always deploy from the **repo root**:

```bash
cd /Users/jakelamkadam/dev/prezzreali-clean
vercel deploy --prod --yes --scope saad-lamkadams-projects
```

If a spurious project already exists, delete it via the dashboard or `echo y | vercel project rm <name> --scope saad-lamkadams-projects`.

## Before enabling workers

Workers are intentionally OFF in v1. Before flipping any `*_ENABLED` flag to `true`:

1. DE 1×1 hydration write path proven in production (snapshot truth — UNKNOWN/FAILED states observable).
2. IT 1×1 locale parser proof (Italian shipping vocabulary).
3. ES 1×1 locale parser proof (Spanish shipping vocabulary).
4. Malta egress/session plan documented, tested, and reversible.
5. Rate, cap, and jitter configured for the worker being enabled.
6. Monitoring dashboard or log alert exists for that worker's failure modes.
7. Rollback plan documented (which env var disables it, which deploy id reverts it).

If any of (1)–(7) is missing, do not enable the worker.

## Manual deploy paths (until G18 is resolved)

### Frontend

```bash
cd /Users/jakelamkadam/dev/prezzreali-clean
vercel deploy --prod --yes --scope saad-lamkadams-projects
```

### Backend

```bash
cd /Users/jakelamkadam/dev/prezzreali-clean
railway up
```

Both require: clean working tree, HEAD on the intended release commit, all `pnpm test` / `cd backend && npm test` green, `pnpm exec tsc --noEmit` clean, `pnpm build` finishes (per INV-BUILD-001 — no hanging build).
