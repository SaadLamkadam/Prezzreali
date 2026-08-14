# Production Observation Log — Lane A

**Lane:** A (read-only production observation, no code changes)
**Window opened:** 2026-05-09 06:53 UTC
**Observer:** Claude (session 631)
**Frontend:** https://prezzreali.mt/ (Vercel, project `malta-price-compare`)
**Backend:** Railway project `PrezzReali_Backend` / service `malta-price-compare` (production)

---

## Probe results — 2026-05-09 06:53 UTC

| Probe | Endpoint | HTTP | Latency | Result |
| --- | --- | --- | --- | --- |
| Homepage | `https://prezzreali.mt/` | 200 | 0.59s | SPA shell served (4323 B) |
| API health | `https://prezzreali.mt/api/health` | 200 | 0.72s | `status=healthy`, db ok, uptime 35010s (~9h45m) |
| Products list | `/api/products?limit=3` | 200 | — | 3 docs returned, all `checkout-only`, `totalPrice=null` (truth-rule consistent) |
| Search | `/api/search?q=iphone` | 200 | — | `mode=catalog`, results returned with `freshnessScore=expired`, `confidence=0.4`, `stale=true` |
| Product page | `/product/B0BNLYT3ML` | 200 | 0.22s | SPA shell (size matches homepage — runtime DOM not asserted) |
| Product API | `/api/products/B0BNLYT3ML` | 200 | 0.78s | DB-backed product `Apple iPhone 14 Pro 256GB`, 4 marketplace rows, all `checkout-only` |

### Health snapshot

```
status=healthy
uptime=35010s
db.ok=true
workerMode={ scraperEnabled:false, refreshWorkerEnabled:false,
             catalogCrawlerEnabled:false, priceAlertsEnabled:false,
             searchRefreshEnabled:false, cronDisabled:false }
snapshotIndexStatus.state=skipped
marketplaceBreakers={ DE:{open:true,recentFailures:3},
                      IT:{open:true,recentFailures:3} }
```

---

## Findings

### F1 — Worker flags are off (as expected) ✅

`workerMode` shows every worker flag `false` (`scraperEnabled`, `refreshWorkerEnabled`, `catalogCrawlerEnabled`, `priceAlertsEnabled`, `searchRefreshEnabled`). This satisfies the Headless Worker Bootstrap Rule for the static health-check signal.

### F2 — Live scrape attempts in Railway logs ⚠️

Railway logs show continuous `Amazon search scrape` log lines on DE/IT/FR/ES at sub-second intervals:

- 96 of the last ~100 lines are `Amazon search scrape` / `Search skipped — circuit breaker open` / `Marketplace blocked`.
- Sample queries: `philips oneblade pro`, `oral-b io series 9` — these arrive in regular bursts, **not consistent with organic user search**.
- Log lines contain no `refreshWorker`, `catalogCrawler`, `searchRefresh`, or `hydrat*` markers.
- All scrape attempts are short-circuited (`Search skipped — circuit breaker open` for DE & IT; breakers open until 06:53:39–40 UTC, recentFailures=3).

**Interpretation:** something is dispatching marketplace search calls into the scrape pipeline despite all worker flags reporting `false`. Possible sources:
1. `cronDisabled=false` — node-cron jobs inside `server.js` may be firing.
2. A code path on the search route that opportunistically scrapes when DB results are stale (the `iphone` response had `stale=true`, `confidence=0.4`).
3. A residual periodic job not gated by the documented worker flags.

This is a **potential violation** of:
> Public user actions must never trigger catalog crawling, scraping, or delivery hydration.
and the Worker Lifecycle Rule (workers must be explicitly enabled or disabled — not implicitly running).

Circuit breakers being open today means **no outbound Amazon traffic is actually leaving the box**, but the dispatch path is alive. Recommend Lane B / owner: trace which scheduler is producing these queries and gate it behind a flag, or document it as an intentional fallback.

### F3 — No hydration / no fresh refresh ✅

No log entries reference hydration writes, `OfferSnapshot` writes, or refresh worker activity. Consistent with disabled workers.

### F4 — Data is stale but truthful ✅

- `iphone` search results show `freshnessScore=expired`, `ageMinutes=7111` (~5 days), `stale=true`.
- All `totalPrice` values are `null` for `shippingPriceSource=checkout-only` rows — Product Truth Rule #1 honored.
- `affiliateUrl` is present on confirmed-purchasable rows in search response (DE/IT/FR/ES) and `null` on the unconfirmed product-list rows. Acceptable for staleness/confidence visibility.

### F5 — Marketplace circuit breakers open on DE & IT ⚠️

Both DE and IT have `recentFailures=3` and breakers open. FR/ES not listed (likely closed). Owner should confirm whether breaker windows are healing or stuck.

### F6 — Vercel deployments healthy ✅

Last 14 production deployments all `● Ready`. Most recent: 10h ago.

### F7 — Product page returns SPA shell only

`/product/B0BNLYT3ML` returns the same 4323 B SPA shell as the homepage. Per the **Runtime Data Proof Rule**, SPA `200` is not product proof. Backend `/api/products/:asin` does return DB-backed product data, but rendered DOM was not asserted (no Playwright run inside the Lane A scope).

---

## Status

| Check | Status |
| --- | --- |
| Homepage 200 | ✅ |
| API health healthy | ✅ |
| `/api/products?limit=3` returns data | ✅ |
| `/api/search?q=iphone` returns data | ✅ |
| `/product/:asin` route serves | ✅ (shell only — DOM unverified) |
| Workers remain off (flag check) | ✅ |
| No scraper/hydration logs | ❌ — scraper dispatch active (F2) |
| Vercel deploys healthy | ✅ |
| MongoDB connectivity | ✅ |

---

## Open items for next observation tick

1. Identify the source of the periodic Amazon search scrape dispatcher (F2). Likely node-cron in `server.js` since `cronDisabled=false`.
2. Watch DE/IT circuit-breaker state over the next 6h: are they healing or persistently flapping?
3. Confirm `/product/:asin` rendered DOM via Playwright or `curl | grep` for a price/marketplace token (Runtime Data Proof Rule).
4. Recheck `lastSuccessfulRefresh` after 24h — currently the freshest data is ~5 days old.

---

## Next probe

Schedule next probe in 6–12h. Re-run all 7 checks; append a new dated section to this file.

---

## Incident — 2026-05-09 09:10 UTC — Dispatch leak (P1)

**Verdict:** DISPATCH LEAK FIXED (locally; deploy pending operator approval).

### Root cause

`GET /api/products?deals=true` (or `?discover=true`) at [backend/src/routes/products.js:209](backend/src/routes/products.js#L209) was firing-and-forgetting `discoverHomepageDeals(db)` on every request, with **no worker-flag gate**. That function iterates the hardcoded `CATEGORY_DISCOVERY_QUERIES` map in [backend/src/services/dealDiscovery.js:20](backend/src/services/dealDiscovery.js#L20) (~130 queries including `philips oneblade pro`, `oral-b io series 9`) and calls `searchAllMarketplaces(query, ['DE', 'IT'])` for each one. The frontend hits this endpoint on homepage load, so every visitor triggered a 130-query background scrape sweep.

The dedicated cron path (server.js → startCron) was correctly gated. The **public-route fast path** was the leak.

### Why workerMode flags read `false` while scrape attempts logged

`workerMode` reflects only the env-flag config; it does not reflect whether public routes opportunistically dispatch scrape work. The Worker Lifecycle Rule in CLAUDE.md was satisfied for background workers but bypassed by a public-route shortcut.

### Why /health said `cronDisabled=false`

`cronDisabled` was hard-wired to `SKIP_CRON=true`. It did not reflect the *effective* cron-start condition that server.js actually evaluates (`scraperEnabled && (catalogCrawlerEnabled || priceAlertsEnabled)`). The flag was misleading; users reading `/health` could not tell that cron would never start.

### Why circuit breakers prevented user-visible damage

DE & IT breakers were already open (recentFailures=3). `fetchWithRetry` short-circuits at the breaker check before any network call, so dispatch happened but no Amazon traffic actually left Railway. **This is luck, not design.** Breakers are not a substitute for a disabled dispatch gate.

### Fix

| File | Change |
| --- | --- |
| [backend/src/config/workerLifecycle.js](backend/src/config/workerLifecycle.js) | Added derived `cronEffectivelyDisabled` and `backgroundDispatchEnabled` fields. `backgroundDispatchEnabled` is the single source-of-truth gate for any public-route path that initiates Amazon scraping; it is `true` only when `SCRAPER_ENABLED=true && CATALOG_CRAWLER_ENABLED=true`. |
| [backend/src/routes/products.js](backend/src/routes/products.js) | Gated `discoverHomepageDeals()` behind `lifecycle.backgroundDispatchEnabled`. When the gate is closed, the route still serves DB results and now sets header `X-Discovery-Disabled: 1`. |
| [backend/src/routes/health.js](backend/src/routes/health.js) | `/api/health` now exposes `cronEffectivelyDisabled` and `backgroundDispatchEnabled`. `cronDisabled` retained for backwards compatibility. |
| [backend/src/config/workerLifecycle.test.js](backend/src/config/workerLifecycle.test.js) | +8 tests covering effective-cron-state and background-dispatch-gate truth table. |

### Verification (local)

- `node --test src/config/workerLifecycle.test.js` — 14/14 pass.
- `npm test` (full backend suite) — 533/533 pass, 98 suites, 0 fail.

### Production smoke checklist (post-deploy)

- [ ] `/api/health` shows `workerMode.cronEffectivelyDisabled: true` and `workerMode.backgroundDispatchEnabled: false`.
- [ ] `curl -i 'https://prezzreali.mt/api/products?deals=true'` returns 200 with header `X-Discovery-Disabled: 1`.
- [ ] Railway logs show no new `Amazon search scrape` lines for 10–15 min after deploy.
- [ ] `/api/search?q=iphone` still returns catalog results.
- [ ] `/api/products?limit=3` still returns rows.

### Files NOT touched (per minimal-footprint rule)

- frontend
- product page components
- hydration mapping
- workers themselves (refreshWorker, searchRefreshWorker, catalogCrawler)
- cron/index.js (already correctly gated by server.js)

### Remaining risks / follow-ups

- **G-SEARCH-STALENESS** (separate item): catalog search results are 5 days stale (`ageMinutes=7111`, `confidence=0.4`) because refresh workers are intentionally off. Acceptable for v1 if honestly labelled in UI; needs a tracked entry in `docs/KNOWN_GAPS.md`.
- DE & IT marketplace breakers still open. After the fix lands, we should see breaker `recentFailures` stop incrementing because no new scrape attempts will be made — that is itself a confirmation signal.
- Any other public route that calls `searchAllMarketplaces`, `searchMarketplace`, `productHydrator`, or enqueues `hydrate`/`offer`/`quote` jobs without checking `lifecycle.backgroundDispatchEnabled` is a latent equivalent leak. Audit candidates: `routes/search.js` (4 call sites), `routes/products.js` rehydrate, `services/dealDiscovery.js` (now gated by caller).

---

## Verdict — 2026-05-09 08:49 UTC

**DISPATCH LEAK FIXED IN PRODUCTION.**

### Evidence

**Deploy identity**
- Commit: `01dc4cf64e9d84336d50a3911acdfe70c443496d` (`fix(backend): gate homepage deal discovery behind worker flags`)
- Cutover: 2026-05-09 08:35:27 UTC
- Verification window: 2026-05-09 08:35:27 → 08:49:07 UTC (≈14 min)

**`/api/health` (08:49:07 UTC)**
```json
{
  "status": "healthy",
  "uptime": 839,
  "commitHash": "01dc4cf64e9d84336d50a3911acdfe70c443496d",
  "workerMode": {
    "scraperEnabled": false,
    "refreshWorkerEnabled": false,
    "catalogCrawlerEnabled": false,
    "priceAlertsEnabled": false,
    "searchRefreshEnabled": false,
    "cronDisabled": false,
    "cronEffectivelyDisabled": true,
    "backgroundDispatchEnabled": false
  },
  "db": { "ok": true },
  "marketplaceBreakers": {}
}
```

- Uptime monotonic since cutover (no crash/restart).
- All five worker flags `false`.
- `cronEffectivelyDisabled: true` and `backgroundDispatchEnabled: false` — new fields reporting the truth that prior `cronDisabled: false` masked.
- `marketplaceBreakers: {}` empty — no failure events recorded against DE/IT/FR/ES since cutover, because no scrape was dispatched. (Pre-fix the breakers had `recentFailures: 3` open on DE & IT; post-fix the failure counter has not advanced.)

**Railway logs (last ~300 lines tailed at 08:49 UTC)**
- `grep -cE "Amazon search scrape" /tmp/rail-logs.txt` → **0**
- Earliest log line is the post-cutover `POST /api/analytics` at 08:35:09 (note: timestamp drift on log shipping; cutover is the authoritative anchor).
- No `Search skipped — circuit breaker open`, no `Marketplace blocked`, no `Cron: enqueued stale offer refreshes`.
- Only `request completed` lines for normal API traffic.

**Smoke checks**
| Check | Expected | Observed |
| --- | --- | --- |
| `/api/health` workerMode flags | all false; `cronEffectivelyDisabled: true`; `backgroundDispatchEnabled: false` | ✓ matches |
| `curl -i /api/products?deals=true` | HTTP 200 + `x-discovery-disabled: 1` | ✓ HTTP 200, header present |
| `/api/search?q=iphone` | catalog rows, no live scrape | ✓ catalog rows returned |
| `/api/products?limit=3` | DB rows | ✓ rows returned |
| Railway logs ≥10 min quiet | zero `Amazon search scrape` | ✓ zero |

### Closure

The v1 contract — *workers off means no background scraper dispatch* — is now enforced at the public-route boundary, not just at cron/worker startup. Circuit breakers are no longer the de-facto safety net.

### Open follow-ups (not blocking closure)

1. **Latent-equivalent-leak audit** — `backend/src/routes/search.js` (4 call sites: 1278, 1446, 1540, 1634) and the `routes/products.js` rehydrate path all reach `searchAllMarketplaces`/`searchMarketplace`/`productHydrator`. Each must be checked for an equivalent missing `backgroundDispatchEnabled` gate. Track as a separate audit item.
2. **G-SEARCH-STALENESS (P1)** — catalog data is ≥5 days stale by design while refresh workers are off. Frontend must label honestly per UX Copy Rule. Tracked in `docs/KNOWN_GAPS.md`.
3. **Pre-commit auto-staged unrelated files** — commit `01dc4cf` picked up `.circleci/config.yml` and `docs/CI_RECOVERY.md` from the untracked working tree. Not destructive but the pre-commit hook should be reviewed so commits stay minimal-footprint.
