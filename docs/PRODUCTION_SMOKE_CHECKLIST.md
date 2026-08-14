# Production Smoke Checklist

Run this checklist after any production deploy (frontend or backend), or before declaring a release verified.

No secrets required. None of these checks scrape, mutate the database, or trigger workers.

## Quick run

```bash
pnpm smoke:production
# or against staging:
BASE_URL=https://staging.prezzreali.mt pnpm smoke:production
```

The script (`scripts/smoke-production.js`) automates checks 1, 2, 3, 4, 5, and 7 below as read-only HTTP calls and exits non-zero on any failure. Steps 6 (compare→product redirect, browser-only) and 8 (forbidden copy in shipped JS) still require manual verification.

The script selects an ASIN by: homepage prerendered HTML → `/api/products?limit=3` → fallback `B0D795NVCM` (override with `SMOKE_FALLBACK_ASIN`).

## 1. Homepage loads

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://prezzreali.mt/
```

Expected: `200`.

## 2. Health endpoint returns the new shape

```bash
curl -s https://prezzreali.mt/api/health | python3 -m json.tool
```

Expected JSON keys present:
- `status: "healthy"`
- `db.ok: true`
- `workerMode` (object)
- `snapshotIndexStatus` (object)
- `marketplaceBreakers` (object)
- `marketplaceRanking` (array)
- recent `uptime` if a fresh deploy is being verified (low value)

If `workerMode` or `snapshotIndexStatus` is missing, the backend is the **old** image — investigate before declaring verified.

## 3. Worker mode matches the intended release policy

Inside the `/api/health` response, inspect `workerMode`.

For a worker-enabled release, the smoke script records enabled workers as
informational. For a worker-off release, run:

```bash
EXPECT_WORKERS_OFF=true npm run smoke:production
```

and require:

```json
{
  "scraperEnabled": false,
  "refreshWorkerEnabled": false,
  "catalogCrawlerEnabled": false,
  "priceAlertsEnabled": false,
  "searchRefreshEnabled": false
}
```

If the worker flags do not match the release policy, stop and reconcile against
`railway variables --kv` before continuing.

## 4. Product API returns product-specific response

Pick a real production ASIN from the homepage compact-card grid. As of 2026-05-09: `B0D795NVCM` is known to exist in production.

```bash
curl -s https://prezzreali.mt/api/products/B0D795NVCM | python3 -m json.tool | head -30
```

Expected: 200 with `asin`, `canonicalTitle`, and a `prices[]` array containing per-marketplace rows. Not a generic `Product not found`.

## 5. Product page opens

```bash
curl -s -o /dev/null -w "%{http_code}\n" https://prezzreali.mt/product/B0D795NVCM
```

Expected: `200` (SPA shell). The decision page renders client-side; full DOM verification requires a browser.

## 6. ASIN compare redirects to product route

```bash
curl -s -o /dev/null -w "%{http_code}\n" "https://prezzreali.mt/compare?q=B0D795NVCM"
```

Expected: `200` (SPA shell). The route reads `q=`, recognizes the ASIN pattern, and client-side navigates to `/product/B0D795NVCM`. Browser verification: open the URL and confirm the address bar updates to `/product/...`.

## 7. Text search works

```bash
curl -s "https://prezzreali.mt/api/search?q=iphone&limit=2" | head -c 400
```

Expected: 200 with `mode: "catalog"` and a non-empty `products[]`.

## 8. Forbidden copy absent in shipped frontend

```bash
JS=$(curl -sL https://prezzreali.mt/ | grep -oE '/assets/[A-Za-z0-9_-]+\.js' | sort -u)
TMP=$(mktemp)
for u in $JS; do curl -sL "https://prezzreali.mt$u"; done > "$TMP"
for s in "Find Cheapest Price" "live prices" "real shipping included" \
         "The real price of Amazon" "Malta gets overcharged" \
         "cheapest in seconds" "Buy directly from the cheapest"; do
  grep -qi "$s" "$TMP" && echo "FORBIDDEN PRESENT: $s" || echo "absent: $s"
done
rm -f "$TMP"
```

Expected: every line says `absent: …`. Any `FORBIDDEN PRESENT` line is a release blocker.

## 9. No old backend health shape

If `/api/health` does not contain `workerMode` and `snapshotIndexStatus`, the backend is the May-4-or-earlier image. Investigate Railway deployment status before declaring the release verified.

## 10. No marketplace breaker loop

`/api/health` `marketplaceBreakers` must be `{}` or contain only closed breakers. Repeating `Refresh worker tick threw err="isMarketplaceBlocked is not defined"` lines in `railway logs` indicate the old broken May-4 image is back — stop and investigate before any further deploys.
