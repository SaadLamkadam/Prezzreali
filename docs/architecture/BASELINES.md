# Baselines

What "normal" looks like across the four operational surfaces of PrezzReali.
The [TRUTH_REGISTRY](TRUTH_REGISTRY.md) defines what *must* be true; this file
defines what *typically* is true so deviations can be detected.

Each baseline has:
- **Metric** — what we measure
- **Today** — the value captured at baseline time (steady state, not best-case)
- **Expected** — the band a healthy system stays inside
- **Alert at** — the threshold where someone should look
- **How to measure** — the canonical command to reproduce the number

Baseline captured: **2026-04-30** in `development` env, against local Mongo, ~5 min after a clean worker restart, 170 catalog products, 67–546 confirmed-delivered rows hydrated during the run.

When a real production run replaces these numbers, append a new column rather than overwriting — the audit trail matters.

---

## 1. Frontend baseline

UI surfaces, bundle, render, page-level claims. Measured against the dev server (`localhost:8080` Vite + `localhost:5001` API).

### 1.1 Bundle (after `npm run build`)

| Metric | Today | Expected | Alert at | How to measure |
|---|---|---|---|---|
| Total JS, raw | 738 KB | < 900 KB | > 1.1 MB | `cat dist/assets/*.js \| wc -c` |
| Total JS, gzipped | 222 KB | < 280 KB | > 350 KB | `cat dist/assets/*.js \| gzip -9 \| wc -c` |
| Largest single chunk | 148 KB | < 200 KB | > 250 KB | `ls -laS dist/assets/*.js \| head -2` |
| Dist total (incl. images, fonts) | 2.3 MB | < 3 MB | > 4 MB | `du -sh dist` |

The web rules in `~/.claude/rules/web/performance.md` set landing-page JS at 150 KB gz. We're over because of `cheerio`-equivalents, GSAP-style libs, and shadcn UI. Treat 222 KB as the floor we're working downward from, not the target.

### 1.2 Page render & truth signals

| Surface | Expected state when fresh | When stale (> 2h) | When backend down | Today |
|---|---|---|---|---|
| `/` Hero (`HeroPriceComparison`) | 1–3 product rows + footnote `'Updated hourly · shipping included'` | Same rows, footnote → `'Refreshing prices · check individual results for freshness'` (R-004) | Section silent (returns `null`) | OK — see freshness-gated copy |
| `/` Hero stats line (`HeroLiveStats`) | `{N} ASINs · {N} Malta-deliverable offers · last refresh {age}` | Same line, age advances | `'stats.lineFallback'` ("Live catalog · refreshed continuously") | 170 ASINs · 519 Malta-deliverable · last refresh 7h ago |
| `/` Featured Deals | ≥ 5 cards, each with a verified total + spread | Same cards (cached) | `<FeaturedDealsEmpty />` | 5 cards |
| `/compare?q=...` results | 1+ result cards or `<NoResultsBlock />` | Cards + `DegradedBanner` if `liveSearch.data.degraded` | `<NoResultsBlock />` with fallback marketplace links | OK |
| `/compare` "Best Deal" badge | Visible on cheapest row when `purchasableCount ≥ 2` (R-003) | Same | Hidden | OK |
| `/how-it-works` FAQ | 8 entries incl. paid-placement (mirrors `faqLd()`) | Same | Same (static content) | 8 entries |
| `/api/health` chip (planned) | `db.ok: true`, all marketplaces sampled < 1h | Marketplace-specific stale flag | 503 → site banner | New: see Backend §2.4 |

### 1.3 Freshness claim activation

| Claim | Where | Active when | Inactive copy |
|---|---|---|---|
| "Updated hourly · shipping included" | Hero footnote | `stats.lastRefreshAgeSeconds <= 7200` | `'hero.examples.footnoteStale'` |
| Cache freshness chip ("Updated 4 min ago") | Compare page | `liveSearch.data.mode === 'scraped-cached'` and `cachedAt` present | Hidden |
| `DegradedBanner` | Compare page | `liveSearch.data.degraded === true` | Hidden |
| `StaleClickGate` modal | On affiliate click | `cacheAgeSeconds > threshold` (in `verification/budget.ts`) | Direct redirect |

### 1.4 Locale coverage

| Metric | Today | Expected | Alert at |
|---|---|---|---|
| Locales bundled | 6 (en, de, it, fr, es, mt) | 6 | < 6 |
| Keys missing in any locale | 0 (verified post-PR by inspection) | 0 | ≥ 1 |
| `'table.deliveryNotStated'` exists in all locales | yes | always | locale missing |

---

## 2. Backend baseline

Express server on `:5001`. Measured at p50 over 5 sequential requests, warm cache, local Mongo.

### 2.1 API latency

| Endpoint | Today (p50) | Expected | Alert at | How to measure |
|---|---|---|---|---|
| `GET /api/health` | 1 ms | < 50 ms | > 200 ms | `curl -w "%{time_total}" /api/health` |
| `GET /api/stats` | < 1 ms | < 100 ms | > 500 ms | same |
| `GET /api/products?limit=10` | 3 ms | < 80 ms | > 300 ms | same |
| `GET /api/products?deals=true&limit=5` | 8 ms | < 200 ms | > 800 ms | same |
| `GET /api/search?q=<term>` (cache hit) | 6 ms | < 200 ms | > 800 ms | with cached query |
| `GET /api/search?q=<term>` (cold) | n/a | < 5 s | > 10 s | first-ever query, scraped path |

These are local numbers; production over the wire will be higher by network RTT plus any CDN cold-start.

### 2.2 Success rates (rolling 50-sample window)

| Marketplace | Today | Expected | Alert at | Source |
|---|---|---|---|---|
| IT | 100 % | ≥ 80 % | < 60 % | `marketplaceMetrics.IT.successRate` |
| DE | 100 % | ≥ 80 % | < 60 % | same |
| FR | n/a (no samples yet) | ≥ 70 % | < 50 % | same |
| ES | n/a (no samples yet) | ≥ 70 % | < 50 % | same |

Per-marketplace circuit breaker: `marketplaceBreakers.<MP>.open` should be `false`. If `open: true` for > 5 min on any marketplace, surface in UI banner.

### 2.3 Latency per marketplace (Amazon scrape)

| Marketplace | Today p50 | Expected p50 | Today p95 | Alert at p95 |
|---|---|---|---|---|
| IT | 2021 ms | < 3 s | 2868 ms | > 5 s |
| DE | 2252 ms | < 3 s | 3501 ms | > 5 s |

Sustained p95 > 5 s usually means a WAF / captcha gate; the breaker should trip naturally.

### 2.4 Process health

| Metric | Today | Expected | Alert at |
|---|---|---|---|
| `/api/health` `db.ok` | `true` | `true` | any `false` |
| `/api/health` HTTP status | 200 | 200 | 503 (DB down) |
| `process.uptime()` | 548 s (post-restart) | continuous; resets only on deploy | spontaneous reset > 1× / day |
| Pending `refresh_jobs` after 10 min steady-state | 0 | < 50 | > 200 (worker stuck) |

### 2.5 Error rate (rolling)

| Endpoint class | Expected 5xx rate | Alert at |
|---|---|---|
| `/api/products*` | 0 % | > 1 % over 5 min |
| `/api/search` | < 0.5 % | > 5 % over 5 min |
| `/api/affiliate/*` | 0 % | > 1 % over 5 min |
| Background scrape per marketplace | < 40 % (per breaker logic) | > 60 % triggers breaker |

---

## 3. BackOps baseline

Database, queues, jobs, caches. The boring-but-loud surfaces.

### 3.1 MongoDB collections

| Collection | Today | Expected | Alert at | Notes |
|---|---|---|---|---|
| `products` | 170 | grows monotonically (worker discovers + ingest) | shrinks | Backed by ASIN unique index |
| `refresh_jobs` (pending) | 0 | < 50 in steady state, spikes OK after restart | > 200 sustained | Worker is stuck if not draining |
| `refresh_jobs` (inflight) | 0 | < `MAX_CONCURRENT_PER_MARKETPLACE × 4` ≈ 12 | > 50 | Stale claims (need `reclaimStuck`) |
| `refresh_jobs` (completed) | 680 | grows | TTL or archive when > 100 k | No TTL today |
| `refresh_jobs` (failed) | 0 | < 5 % of completed | > 20 % | Investigate fail reason |
| `search_cache` | 2 | grows up to hot-queries cap | shrinks unexpectedly | TTL: see `freshnessPolicy.js` |
| `scraper_cache` | 0 | legacy, may stay 0 | n/a | Replaced by `search_cache` |
| `analytics_events` | 0 | grows; TTL 90 days (`receivedAt`) | TTL not running (collection unbounded) | TTL configured in `db/connection.js` |
| `affiliate_clicks` | 0 | grows monotonically | resets unexpectedly | Critical for trust-loop survey |

### 3.2 Worker (refreshWorker)

| Metric | Today | Expected | Alert at |
|---|---|---|---|
| Last sample timestamp per marketplace | within 5 min | within 30 min | > 2 h silent |
| Concurrent hydrations per marketplace | 0–3 | ≤ 3 (`MAX_CONCURRENT_PER_MARKETPLACE`) | > 5 |
| Reclaim cycles | one every loop | > 0 / hour | 0 / hour |
| Hydration throughput | ~6 rows/s observed (340 ms / row) | 1–10 rows/s | < 0.5 row/s sustained |

### 3.3 Cron / search-refresh worker

| Metric | Today | Expected | Alert at |
|---|---|---|---|
| `search_cache` warming | curated hot_queries refreshed | ≥ 80 % hot-query coverage | < 50 % |
| Run cadence | continuous (run-forever loop) | always running | exited > 60 s ago |

### 3.4 Cleanup / migration recipes

Already documented in [`TRUTH_REGISTRY.md` Appendix](TRUTH_REGISTRY.md#appendix--common-cleanup-recipes). One canonical place — keep recipes there, not duplicated here.

---

## 4. Network baseline

Inbound (browsers ⇆ our server) and outbound (us ⇆ Amazon).

### 4.1 Inbound — security headers (production)

| Header | Today | Expected | Alert if missing |
|---|---|---|---|
| `Strict-Transport-Security` | `max-age=15552000; includeSubDomains` | always set | yes |
| `X-Content-Type-Options` | `nosniff` | always | yes |
| `X-Frame-Options` | `SAMEORIGIN` | `DENY` or `SAMEORIGIN` | yes |
| `Referrer-Policy` | `strict-origin-when-cross-origin` | strict-origin or stricter | yes |
| `Content-Security-Policy` | nonce-based with stripe domains allowed | matches helmet config | regression in scope |
| `X-Robots-Tag` | `noai, noimageai` | unchanged — opts out of AI training | dropped |
| `TDM-Reservation` | `1` + `TDM-Policy` URL | unchanged — EU TDMA opt-out | dropped |

### 4.2 Inbound — rate limits

| Surface | Today | Expected | Alert at |
|---|---|---|---|
| Default request limit | `5000 req / 15 min / IP` (per response header) | unchanged | drops to 0 (hammering) |
| `RateLimit-Remaining` | 4995 typical | > 100 most of the time | < 100 sustained per IP |

### 4.3 Outbound — Amazon scrape budget

| Metric | Today | Expected | Alert at |
|---|---|---|---|
| Concurrent fetches per Amazon marketplace | 0–3 | ≤ 3 | > 5 (WAF trip risk) |
| Per-marketplace circuit breaker open | none | open ≤ 5 % of time | open > 25 % of time |
| Captcha rate (failures with captcha signature) | 0 % observed | < 5 % | > 10 % |
| Affiliate redirect carries env tag | yes (placeholder in dev, `mt010203-21` in prod) | always | dev placeholder reaches prod |

### 4.4 CORS

| Setting | Today | Expected | Alert if |
|---|---|---|---|
| `Access-Control-Allow-Origin` | matches `FRONTEND_URL` env | locked to known origins | `*` in production |
| `Access-Control-Allow-Credentials` | `true` | unchanged | becomes `false` w/ session cookies in use |

### 4.5 SEO / discoverability

| Metric | Today | Expected | Alert at |
|---|---|---|---|
| `robots.txt` reachable | n/a (verify post-deploy) | 200 | 404 / 5xx |
| `sitemap.xml` reachable | 200 (route exists in `routes/sitemap.js`) | 200 | non-200 / empty |
| JSON-LD scripts injected on `/` | 4 (`organizationLd`, `websiteLd`, `faqLd`, `howToLd`) | exactly 4 | drift |
| FAQ entries in `faqLd()` | 7 (incl. paid-placement, how-we-make-money) | match `HowItWorks.tsx` | mismatch |
| Hreflang tags | 5 (`en`, `it`, `mt`, `es`, `x-default`) — note `de` and `fr` missing | should be 6 + x-default | open issue |

---

## 5. Extraction accuracy baseline (anti-hallucination)

Captured: 2026-05-04 against the live `malta_price_compare` Mongo. Sample:
35 products / 115 buyable rows (`availabilityStatus ∈ {available, restricted}`).
Companion to TRUTH_REGISTRY **I9**: estimates must never surface as delivered totals.

### 5.1 Shipping-source distribution (avail + restricted rows)

| Source | Today | Expected | Alert at |
|---|---|---|---|
| `confirmed` (Pattern A/B/C, unconditional FREE) | **77 / 115 (67 %)** | ≥ 60 % | < 40 % |
| `inferred` (Pattern D — delivery-date-only, deprecated 2026-05-04) | **23 / 115 (20 %)** | ≤ 20 % | > 30 % |
| `null` / unknown | **15 / 115 (13 %)** | ≤ 25 % | > 40 % |
| `cart-simulated` | 0 | grows once `CART_SIMULATOR_ENABLED=true` | n/a yet |
| `checkout-only` | 0 | ≤ 15 % | > 30 % |

### 5.2 Hallucination probes (TRUTH_REGISTRY I9)

These must be **0** at all times. Anything > 0 is an active hallucination path.

| Probe | Today | Expected | Alert at | Run |
|---|---|---|---|---|
| Rows with `shippingPriceSource: 'inferred'` AND `totalPrice ≠ null` | **23** ⚠️ open | 0 | > 0 (CRITICAL) | `npm run check:invariants` (I9) |
| Rows with `verificationTier ∈ {marketplace-inferred, weight-tariff-estimated, crowdsourced-click}` AND `totalPrice ≠ null` | 0 | 0 | > 0 (CRITICAL) | `npm run check:invariants` (I9) |
| Rows with `totalPrice ≠ null` AND `shippingPrice = null` (I1) | 0 | 0 | > 0 (CRITICAL) | `npm run check:invariants` (I1) |
| Cross-marketplace price spread > 4× (I7 outliers) | 0 | 0 | > 2 / 1000 rows | outlier guard log in `findCheapestAvailable` |

**Open item (R-008):** the 23 inferred-with-total rows are residue from before the
2026-05-04 fix. The hydrator no longer writes them, but pre-existing rows persist
until refreshed. Either rerun discovery to age them out, or apply the cleanup
recipe in TRUTH_REGISTRY appendix adapted for shipping source:

```js
mongosh "$MONGODB_URI" --eval '
const r = db.products.updateMany(
  {},
  { $set: { "prices.$[bad].totalPrice": null, "prices.$[bad].affiliateUrl": null } },
  { arrayFilters: [{ "bad.shippingPriceSource": "inferred", "bad.totalPrice": { $ne: null } }] }
);
print("modified:", r.modifiedCount);
'
```

### 5.3 Reproduce these numbers

```bash
mongosh "$MONGODB_URI" --quiet --eval '
db.products.aggregate([
  { $unwind: "$prices" },
  { $match: { "prices.availabilityStatus": { $in: ["available", "restricted"] } } },
  { $group: { _id: "$prices.shippingPriceSource", n: { $sum: 1 } } },
  { $sort: { n: -1 } }
])'
```

`npm run check:baselines` runs the same probes plus the I9 hallucination guards
under "Extraction accuracy".

---

## Running the checks

The numbers above are reproduced by an automated checker:

```bash
cd backend
npm run check:baselines    # latency, health, BackOps, headers — exits non-zero on alert
npm run check:invariants   # data-truth invariants from TRUTH_REGISTRY.md
npm run check:all          # both
```

`check:baselines` re-runs every measurement in this file, classifies each as PASS / WARN / FAIL against the Expected and Alert at thresholds, and exits 1 if anything is in the alert band. Wire as a pre-deploy gate or a periodic cron.

Override the target with `BACKEND_URL=https://prod.example.com npm run check:baselines` to baseline a remote instance. Sample count is configurable with `SAMPLES=20`.

## How to use this file

1. **At deploy time:** run `npm run check:all`. Any FAIL blocks the deploy. WARN entries don't block but go on the next-week board.
2. **Weekly:** rerun the checks. If a metric has drifted past Expected, decide whether to update the baseline (it's the new normal) or fix the regression.
3. **When adding a new surface:** add it here *and* extend `check-baselines.js` with the corresponding probe. A baseline that says "we don't know" is an open task, not a finished entry.
4. **When intentionally changing an Expected:** update this file in the same PR, with a one-line note in the section header. Silent baseline shift is how teams stop noticing degradation.

This pairs with `TRUTH_REGISTRY.md`: the registry catches lies, the baseline catches drift. Both should be green for a deploy to be confident.
