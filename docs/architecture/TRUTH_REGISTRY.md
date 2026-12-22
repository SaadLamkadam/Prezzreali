# Truth Registry

The PrezzReali site exists for one reason: to tell Maltese shoppers what an
Amazon product *actually* costs delivered to Malta. Every UI element, every
copy line, every backend write either earns that trust or breaks it.

This registry is the canonical list of what must be true. New code, copy, and
features must answer the **Permanent Questions** below and not violate any
**Invariant**. Every invariant has a **Check** so it can be verified in CI,
in prod, or by hand. When something here breaks, the fix is to either
(a) make the code/copy match the invariant, or (b) explicitly amend the
registry with reasoning.

Last reviewed: 2026-05-08 (R-012 added)

---

## Permanent Questions (ask before merging anything)

| # | Question | Why it matters |
|---|---|---|
| Q1 | Does this change cause the site to claim a *delivered total* without verified shipping to Malta? | Item-only prices presented as totals = the lie this site exists to prevent. |
| Q2 | Does this change introduce, modify, or bypass a code path that writes `totalPrice`, `affiliateUrl`, or `availabilityStatus`? | These three fields are the trust contract. They flow directly into UI claims. |
| Q3 | Does the copy make a quantitative claim ("hourly", "live", "X% match", "cheapest")? If yes — what backs it, and what happens when the source is silent? | Stale claims look identical to lies. |
| Q4 | Could this change break, drop, or replace the affiliate tag on outbound clicks? | Revenue and disclosure consistency. The user sees the same Amazon page either way; we lose attribution silently if the tag is mishandled. |
| Q5 | Does this change require backfilling or invalidating existing DB rows? | A code fix without a data migration leaves stale lies in `products.prices[]`. See: 2026-04-30 `dealDiscovery.js:52` regression — 49 rows had to be nullified after the code fix. |
| Q6 | If the backend / worker / a marketplace goes silent, does the UI still tell the user something *true*? | "Healthy" must not be the default at every error boundary. |
| Q7 | Are we adding a feature or surface that needs trust signals (freshness, source, confidence) — and have we provided them? | Trust scales with the number of claims; every new claim adds surface area to defend. |

---

## Invariants

Each invariant is **load-bearing**: violating it produces a user-visible lie or revenue/attribution loss. Severity is what it costs us when broken.

### Data-layer invariants (backend writes)

| ID | Statement | Severity | Check | Enforced in |
|----|---|---|---|---|
| **I1** | `totalPrice !== null` ⇔ `basePrice !== null` AND `shippingPrice !== null`. There is no other valid combination. | CRITICAL | Mongo: `db.products.aggregate([{$unwind:"$prices"},{$match:{$or:[{"prices.totalPrice":{$ne:null},"prices.shippingPrice":null},{"prices.totalPrice":{$ne:null},"prices.basePrice":null}]}},{$count:"liars"}])` → must return `[]`. | [`productHydrator.js`](backend/src/services/productHydrator.js), [`dealDiscovery.js`](backend/src/services/dealDiscovery.js), [`offerListingScraper.js`](backend/src/services/offerListingScraper.js) |
| **I2** | A *terminal* row (`needsHydration: false`) presented as buyable (`availabilityStatus ∈ {available, restricted}`) with an `affiliateUrl` requires I1 to hold. The DB may carry pre-computed affiliate URLs on pending rows — the UI gate is `canHaveAffiliateLink(price)` which already requires confirmed totals. The check enforces the *terminal-state* contract only. | HIGH | `check:invariants` aggregates over `needsHydration:false` + buyable + `affiliateUrl != null` + null totals. | [`canHaveAffiliateLink`](src/lib/products/helpers.ts), `productHydrator.js`, `dealDiscovery.js` |
| **I3** | A row with `needsHydration: false` and `availabilityStatus: 'available'` must have `lastChecked` within the freshness budget (default 1 h; configurable). | HIGH | `db.products.aggregate([...])` finding rows older than budget without re-queue. Worker must keep them refreshed. | `refreshWorker.js`, `freshnessPolicy.js` |
| **I4** | A product surfaced by `/api/products?deals=true` (Featured Deals) has at least one row satisfying I1 *and* the deal score (spread) is computed only from those rows. | HIGH | `routes/products.js` aggregation already filters on `confirmedDeliveredPrices`. Don't introduce alternate dealing endpoints that skip the filter. | [`routes/products.js:170-194`](backend/src/routes/products.js) |
| **I5** | `deliveryEstimate` is sourced verbatim from Amazon. We never invent or interpolate dates. When we don't have one, the field is `null`. | HIGH | Grep for `deliveryEstimate:` in writes — every assignment must come from a parsed Amazon page. | `productHydrator.js` |
| **I6** | `availabilityStatus` is one of `available \| restricted \| no_malta_shipping \| hard_unavailable \| not_sold_here`. Not free-form. | MEDIUM | TS type in `src/types/product.ts`; backend writes must match. | `productHydrator.js` |
| **I7** | Cross-marketplace price spread > 4× without other rows agreeing should not be ranked as the cheapest. (Defends against scraper-extraction mistakes like AirPods 3 at €11.95 vs real ~€140.) | MEDIUM | Outlier guard at the response layer or in `findCheapestAvailable`. **Currently NOT enforced** — open. | TBD |
| **I8** | The affiliate tag set on outbound URLs matches `AMAZON_AFFILIATE_TAG_<MARKETPLACE>` from env, with `mt010203-21` as the production constant. The dev placeholder must never reach prod. | CRITICAL | `backend/src/config/affiliate.js` already validates this in production. CI: refuse a build that doesn't define all 4 tags when `NODE_ENV=production`. | [`backend/src/config/affiliate.js`](backend/src/config/affiliate.js) |
| **I9** | `verificationTier ∈ {confirmed, cart-simulated}` is required before a row's `totalPrice` is surfaced in ranking, deals, or the price comparison table. `marketplace-inferred`, `weight-tariff-estimated`, and `crowdsourced-click` are permissible in the DB as estimates, but must never co-exist with a non-null `totalPrice`. Likewise `shippingPriceSource: 'inferred'` (Pattern D delivery-date-only) must never co-exist with a non-null `totalPrice`. Estimates are not measurements; surfacing them as delivered totals is the same lie I1 prevents. | HIGH | Mongo: `db.products.aggregate([{$unwind:"$prices"},{$match:{$or:[{"prices.verificationTier":{$in:["marketplace-inferred","weight-tariff-estimated","crowdsourced-click"]},"prices.totalPrice":{$ne:null}},{"prices.shippingPriceSource":"inferred","prices.totalPrice":{$ne:null}}]}},{$count:"liars"}])` → must return `[]`. | [`productHydrator.js`](backend/src/services/productHydrator.js), [`dealDiscovery.js`](backend/src/services/dealDiscovery.js) |

### UI / copy invariants (frontend)

| ID | Statement | Severity | Check |
|----|---|---|---|
| **C1** | A "delivered to Malta" total (`PriceComparisonTable`) is never displayed for a row where I1 fails. Pending rows show "from €X" or a skeleton, never a final-looking total. | CRITICAL | [`PriceComparisonTable.tsx`](src/components/PriceComparisonTable.tsx) honours `canBuy = canHaveAffiliateLink(price)` for the buy-eligible state. |
| **C2** | "Ships to Malta — date shown at checkout" only appears when the row already has `canBuy === true`. Pending rows show "Confirming" or "Checking" with a spinner. | HIGH | [`PriceComparisonTable.tsx:368-377`](src/components/PriceComparisonTable.tsx#L368-L377). The fallback for `!canBuy` is `—`. |
| **C3** | "Cheapest in Malta" / "Best Deal" badges require ≥ 2 confirmed totals to be visible. A single confirmed row is just *the* total, not *the cheapest*. | MEDIUM | `findCheapestAvailable` returns a single best; UI must check there is ≥ 2 candidate `available` rows before applying the badge. **Currently soft** — review next pass. |
| **C4** | "Updated hourly" / "Live from Malta" / `cache.updated` chips reflect actual freshness. If the worker is silent > 2 h on a marketplace, the UI must show a `degraded` banner — not the cheerful copy. | HIGH | [`Compare.tsx`](src/pages/Compare.tsx) renders `DegradedBanner` from `liveSearch.data.degraded`. The hero footnote `'hero.examples.footnote': 'Updated hourly · shipping included'` is *unconditional* — see open item below. |
| **C5** | No claim of an aggregate trust statistic (`X% match rate`, `Y verified clicks`) appears anywhere unless it is computed from real survey data, dated, and degrades to `—` when data is missing. | CRITICAL | The post-click survey was unmounted in `507469e`. Until it returns, no copy may make a numerical match-rate claim. |
| **C6** | The affiliate disclosure ([`table.affiliateDisclosure`](src/lib/i18n/locales/en.ts)) is rendered above any cluster of buy buttons. | HIGH | [`PriceComparisonTable.tsx:251-253`](src/components/PriceComparisonTable.tsx#L251-L253). Verify on every page that has an affiliate link. |
| **C7** | The 4 marketplace flags shown in the hero coverage strip are exactly the 4 we actually scrape. If we drop or add a marketplace, both sides must change in the same PR. | MEDIUM | [`Index.tsx:24`](src/pages/Index.tsx#L24) `COVERAGE_MARKETS` and the backend `TRACKED_MARKETPLACES` must be the same set. |
| **C8** | Methodology / paid-placement FAQ entries in `faqLd()` (JSON-LD) and `HowItWorks.tsx` (visible) say the same thing. They must be edited in the same PR. | MEDIUM | grep both files for "paid placement" — answers must be substantively identical. |

### Operational invariants

| ID | Statement | Severity | Check |
|----|---|---|---|
| **O1** | `/api/health` reports unhealthy when MongoDB is unreachable. (Currently it returns `healthy` even with the DB down — surfaced by the 2026-04-30 audit.) | HIGH | Add a `db.admin().ping()` to [`backend/src/routes/health.js`](backend/src/routes/health.js) `GET /` and fail fast. **Currently NOT enforced** — open. |
| **O2** | A marketplace is one of: (a) actively sampled in the last hour, OR (b) circuit-breaker explicitly open with a recorded reason. Silent absence is forbidden. | HIGH | Worker writes a heartbeat; absence > N min trips a synthetic breaker entry rather than appearing "fine". |
| **O3** | Every outbound affiliate URL written to the DB carries a tag from `AMAZON_AFFILIATE_TAG_<MARKETPLACE>` env, never the dev placeholder. Failing this in production must refuse to start. | CRITICAL | Already enforced by `config/affiliate.js`. |
| **O4** | A scraper change that affects price extraction or shipping-cost extraction comes with at least one fixture-driven test. | HIGH | `productHydrator.test.js` & `offerListingScraper.test.js` exist; new scrape paths must add coverage. |
| **O5** | A backend restart re-establishes worker liveness in < 60 s and starts draining `refresh_jobs`. If a deploy leaves `pending` jobs stuck > 5 min after start, the deploy is failed. | MEDIUM | Verify via `db.refresh_jobs.countDocuments({status:"pending"})` decreasing within 5 min of restart. |

---

## Expected Results — verification matrix

What we expect to see when the site is behaving correctly. Use this as the post-deploy / weekly health check.

| Probe | Expected | If different |
|---|---|---|
| `curl /api/health` | `status: healthy`, `uptime > 0`, every marketplace's `lastSampleAt` within 1h, breaker `open: false` for ≥ 2/4 markets. | Investigate worker / breaker. Don't claim "Updated hourly" in UI. |
| Mongo: rows where `totalPrice ≠ null` AND `shippingPrice = null` (I1) | **0** | Code path has regressed to writing item-only totals. Find the writer. Run the cleanup migration in TRUTH_REGISTRY appendix. |
| `curl /api/products?deals=true` | Returns ≥ 5 products, each with at least one row where `basePrice`, `shippingPrice`, `totalPrice` are all numbers. | Either no deals exist (rare — broaden `dealScore`), or I4 has regressed. |
| Search a real query (`/api/search?q=airpods`) | `mode` is one of `catalog`, `scraped-cached`, `scraped-live`. `products` array non-empty. `pagination.totalCandidates` > 0. | Backend → marketplace → fallback chain is broken. Check `marketplaceBreakers`. |
| Frontend Hero examples (`HeroPriceComparison`) | 1–3 product rows, each with a price formatted by `formatPrice`. Section silent if no Malta-deliverable rows exist. | "Live from Malta" copy must not appear without rows; component already does this — confirm. |
| Cross-marketplace price-spread audit (I7) | < 5 % of confirmed products have > 4× spread. Spot-check the top offenders against Amazon. | Scraper extraction is picking accessory/bundle prices. Add fixtures. |
| Affiliate tag in any outbound URL | Matches `AMAZON_AFFILIATE_TAG_<MARKETPLACE>` env in prod. Never `dev-placeholder-not-a-real-tag`. | Refuse to deploy. |
| `mongosh ... db.refresh_jobs.countDocuments({status:"pending"})` after 5 min steady-state | Trends downward, not stuck. | Worker is alive but not draining → check `productHydrator` exception path. |

---

## Registry — open items (as of 2026-04-30)

These are the violations of the registry that exist in the codebase right now. Each is tracked here until closed.

| ID | Invariant | Status | Owner | Plan |
|---|---|---|---|---|
| R-001 | I7 — Outlier guard | **CLOSED 2026-04-30** | – | Implemented in [`findCheapestAvailable`](src/lib/products/helpers.ts) with median-of-others check at `OUTLIER_RATIO = 4`. Skipped for n < 3 candidates. Three regression tests added. |
| R-002 | O1 — DB ping in health | **CLOSED 2026-04-30** | – | [`routes/health.js`](backend/src/routes/health.js) `GET /` and `/ready` now ping Mongo with an 800 ms timeout; return 503 on failure. `/live` stays cheap (process up). |
| R-003 | C3 — "Best Deal" requires ≥ 2 confirmed | **CLOSED 2026-04-30** | – | [`PriceComparisonTable.tsx`](src/components/PriceComparisonTable.tsx) badge now gated on `purchasableCount >= 2`. `FeaturedDeals` already complies via `findPriceSpread`. |
| R-004 | C4 — Hero footnote unconditional | **CLOSED 2026-04-30** | – | [`HeroPriceComparison`](src/components/HeroPriceComparison.tsx) reads `lastRefreshAgeSeconds` from `/api/stats`; falls back to `hero.examples.footnoteStale` when freshness > 2 h or stats unreachable. New string in 6 locales. |
| R-005 | C5 — Trust loop | **CLOSED 2026-04-30** | – | Decision: keep the survey unmounted (the [App.tsx:20](src/App.tsx#L20) note is the existing rationale — too intrusive). Audited the codebase for surviving copy implying aggregate match-rate stats; **none found**. The `SurveyBanner` component, `pendingSurvey` util, and `survey.*` i18n keys remain as inert scaffolding for a future opt-in variant under `/about/data-quality`. C5 is enforced going forward by a defensive grep in `check-invariants.js`. |
| R-006 | I3 — FR/ES coverage | **CLOSED 2026-04-30** | – | Mongo audit (1 h post-restart): FR 137/190 confirmed, ES 147/190, DE 146/190, IT 152/190. All marketplaces are functional; the earlier "no samples" reading was an in-memory metric reset after restart, not a coverage gap. |
| R-007 | CI invariant gate | **CLOSED 2026-04-30** | – | `backend/src/scripts/check-invariants.js` runs I1, I2, I3, I8 against live Mongo and exits non-zero on violation. Wire as `npm run check:invariants` in pre-deploy. |
| R-008 | I9 — 23 inferred-shipping rows still carry a `totalPrice` | **OPEN 2026-05-04** | – | Residue from before the 2026-05-04 inferred-free removal. Hydrator no longer writes them; downstream `routes/search.js` normalizer no longer re-derives them. Backfill: run the cleanup recipe in `BASELINES.md` §5.2 to null the affected `totalPrice` / `affiliateUrl`, then re-run `npm run check:invariants` to confirm I9 returns to 0. |
| R-009 | O3 — Operational observability: `/health/deep`, cron monitoring, canary heartbeat, B2 backup | **CLOSED 2026-05-07** | – | Added `GET /health/deep` to `routes/health.js` exposing queue depth, circuit-breaker states, per-slot cron freshness, and marketplace metrics. `refreshQueue.js` gained `getQueueStats()` (two indexed `countDocuments` reads — no change to write semantics or data integrity). Cron health expanded from 1 to 16 tracked slots via `CHECKS` in `cronHealthCheck.js`. Canary ASIN heartbeat (`B00LH3DMUO`) checks parse health every 6 h per marketplace. Daily MongoDB backup to Backblaze B2 via `Dockerfile.backup`. None of these changes alter product pricing, shipping, or affiliate-link data; they are read-only or side-channel. No invariants I1–I9 are affected. |
| R-010 | O4 — Security hardening: auth, rate-limiting, startup guards, health probe silencing | **CLOSED 2026-05-08** | – | `auth.js`: throws at startup if `JWT_SECRET` missing in production (no silent weak-secret fallback). `products.js`: `POST /ingest` rate-limited to 20 req/min/IP; placeholder inserts use `availabilityStatus: 'no_malta_shipping'` (not `'available'`); `_lastDiscoveryError` state surfaced via `X-Discovery-Stale` / `X-Discovery-Error` response headers. `health.js`: `checkDisk` catch returns `ok: false` and logs `err`; all 3 previously empty `catch {}` blocks replaced with logger.warn. `server.js`: blocks startup if `SKIP_DB=true` in production. `canaryCheck.js`: primary ASINs for DE/FR vs ES/IT are now distinct (`B00LH3DMUO` vs `B00000J1ER`) to prevent a single global delisting killing all monitors. None of these changes alter `totalPrice`, `affiliateUrl`, or `availabilityStatus` write semantics for confirmed prices; they harden guards around those writes. |
| R-011 | Smoke probe `iphone-15-confirmed-totals` fails: stuck rows in `available + shippingPriceSource:null` | **CLOSED 2026-05-08** | – | Root cause: `productHydrator.js` block_missing path (buy-box price visible, no delivery block rendered) left `verificationTier:null`, stored as `shippingPriceSource:null` → API normalised to `'missing'` → `totalPrice:null` → never counted as confirmed. Fix: extended checkout-only detection to fire when `!verificationTier` (not only when `deliveryEstimate \|\| shippingText`). `repair-stuck-hydration.js` migration script: sets existing stuck rows to `availabilityStatus:'checkout-only'` + `needsHydration:true` (re-queues) and force-re-queues B0CJ2LG7DR IT/ES (inferred-free, likeliest path to confirmed). No invariants I1–I9 were weakened; I9 continues to enforce confirmed/cart-simulated only. Data integrity is improved: the `available + missing` impossible state no longer persists. |
| R-012 | G1/G2: Mock data production guard + exchange-rate staleness labelling | **CLOSED 2026-05-08** | – | G1: `_getMockDiscoveryCandidates` in `truth-first-engine.js` now returns `[]` in `NODE_ENV=production`. Method was never called in the live scrape path (confirmed by audit), but the guard is required to prevent future regressions. G2: `EXCHANGE_RATE_DATE` was `new Date()` (re-dated on every restart, hiding staleness). Fixed to hardcoded snapshot `'2026-05-08'`. Added `EXCHANGE_RATE_SOURCE` (`'snapshot'`/`'snapshot-stale'`/`'env'`) and `price_conversion_source` on resolver output for GBP/USD-priced items. Env overrides `EXCHANGE_RATE_GBP_TO_EUR`, `EXCHANGE_RATE_USD_TO_EUR`, `EXCHANGE_RATE_DATE` documented in `.env.production.example`. Non-EUR converted prices now carry `price_conversion_source: 'snapshot-stale'` when rate age exceeds 30 days — downstream must not treat these as `confirmed`. |

---

## Closed items (audit log)

Keep this list. Each entry is a bug we shipped, the registry rule that would have caught it, and what we did. This is how the registry earns its keep.

| Date | What broke | Invariant | Fix | Backfill |
|---|---|---|---|---|
| 2026-04-30 | `backend/src/services/dealDiscovery.js:52` set `totalPrice = card.basePrice` while `shippingPrice = null` — a "delivered total" claim with no shipping verified. 49 contaminated rows in DB. | I1 | Code: `totalPrice: null` and an inline comment naming the invariant. | Mongo: `updateMany` with `arrayFilters` to null out 49 bad rows. |
| 2026-04-30 | Backend process ran 33h with a dead Mongo connection; `/api/health` still reported `healthy`. Worker silently halted; metrics `lastSampleAt` stale by ~33h. | O1, O2 | Process restart. R-002 tracks the deeper fix (real DB ping). | None — data was untouched, just stale. |
| 2026-04-30 | Copy `'table.deliveryNotStated': 'Delivery date not stated by Amazon'` rendered on rows that already passed `canBuy`, implying delivery itself was uncertain. | C2 | Reworded to `'Ships to Malta — date shown at checkout'` across all 6 locales. | None — copy-only. |
| 2026-04-30 | Scraper extraction picked the wrong DOM node on `B0BDJ6QBTL` (AirPods 3) → IT base €11.95, DE €96.01 vs real ~€140. Without a guard, the cheapest claim was wildly wrong. | I7 | Added median-of-others outlier filter inside `findCheapestAvailable`. Backend extractor still needs targeted fix; the guard is a defence-in-depth layer until then. | None — purely a UI ranking change. |
| 2026-04-30 | `/api/health` reported `status: healthy` while Mongo was unreachable for 33 h. Worker silently halted; metrics stale. | O1, O2 | Health probe now pings Mongo with 800 ms timeout and returns 503 on failure. `/ready` likewise. | Process restart. |
| 2026-04-30 | Hero footnote `'Updated hourly · shipping included'` was unconditional copy that stayed truthful only while the worker was alive. | C4 | Component now reads `/api/stats.lastRefreshAgeSeconds` and switches to `hero.examples.footnoteStale` past 2 h. Falls back to stale copy on stats fetch failure. | None — copy-only. |
| 2026-04-30 | "Best Deal" badge appeared on a row that was the *only* confirmed candidate, implying a comparison that didn't exist. | C3 | Gated on `purchasableCount >= 2` in `PriceComparisonTable`. `FeaturedDeals` already complied. | None — display-only. |
| 2026-04-30 | Earlier reading "FR/ES no samples" suggested a coverage gap. Mongo audit shows all 4 marketplaces have hydrated 137–152/190 confirmed rows — the no-samples reading was an in-memory metric reset post-restart, not a coverage gap. | I3 | None needed; data is healthy. Documented in registry to prevent re-investigation. | None. |
| 2026-05-04 | Delivery-date-only PDP text could be treated as inferred-free shipping, and terminal rows could carry outbound URLs before verified Malta postage. | I1, I2, C1, C2 | Removed inferred-free shipping; delivery date without an explicit postage line now leaves `shippingPrice` / `totalPrice` unknown. Delivered totals, ranking, and buy CTAs require verified shipping (`confirmed` or explicitly enabled `cart-simulated`). Free shipping only parses from unconditional Amazon-stated free-delivery copy, excluding Prime / first-order / minimum-order promos. | Existing cached inferred-free rows should age out via normal refresh; if production contains stale `shippingPriceSource:"inferred"` rows with `totalPrice != null`, rehydrate or null their totals before featuring. |
| 2026-04-30 | C5 had no enforcement mechanism — a future PR could silently introduce "94% matched" copy without survey data behind it. | C5 | Defensive grep in `check-invariants.js` flags suspect locale strings as WARN. Companion to the unmounted survey decision. | None. |
| 2026-04-30 | No CI gate ensured `check:invariants` / `check:baselines` ran on every PR. Registry could rot without anyone noticing. | (process) | New `.github/workflows/quality.yml`: frontend typecheck + tests + bundle-size gate, backend tests + invariants against ephemeral Mongo, **drift gate** that blocks merges touching truth-bearing files without updating `TRUTH_REGISTRY.md` / `BASELINES.md`. Override with `[skip-truth-check]` in commit message. | None. |
| 2026-04-30 | Real bug, captured by `probe-extraction.js` against amazon.it/dp/B0BDJ6QBTL: the buy-box `.priceToPay` element ships with an EMPTY `.a-offscreen` child while the visible €97.02 lives across `a-price-symbol/whole/fraction` spans. The original `extractPrice` cascade fell through to the generic `span.a-price .a-offscreen` selector and grabbed a cross-sell accessory at €11.95 (rendered earlier in document order). The outlier guard hid it from "Best Deal" UI but the wrong figure was still in the DB. | I7 (the symptom), root cause in extraction | Rewrote `extractPrice` to (a) prefer `.priceToPay` inside strict containers, (b) fall back to the price element's full `.text()` when `.a-offscreen` is empty (rebuilds from symbol/whole/fraction spans), (c) only fall back to generic `.a-price` last and only outside excluded contexts. 2 new fixture tests pin the fix. Verified live: `B0BDJ6QBTL/IT` now extracts €97.02. | Re-hydrated 2 ASINs; future re-scrapes will correct the rest of the corpus. |
| 2026-04-30 | Multiple stale `nodemon` processes (4 of them) were running concurrently. Each had loaded an older snapshot of `productHydrator.js` and was competing for jobs from the same queue. New code edits did not take effect because old workers kept claiming jobs. | (operational) | Killed orphans, restarted single nodemon. Worth adding a one-process guard to `npm run dev` later. | None — symptom resolved on restart. |

---

## Appendix — common cleanup recipes

### Null out rows that violate I1
```js
mongosh --eval '
use("malta-price-compare");
const r = db.products.updateMany(
  {},
  { $set: { "prices.$[bad].totalPrice": null, "prices.$[bad].affiliateUrl": null } },
  { arrayFilters: [{ "bad.totalPrice": { $ne: null }, "bad.shippingPrice": null }] }
);
print("modified:", r.modifiedCount);
'
```

### Re-queue all stale rows older than freshness budget
```js
// Add `needsHydration: true` to any price row whose lastChecked is > 1h old.
// The worker will pick them up on the next pass.
```

### Spot-check a single ASIN against Amazon
```bash
curl -s "http://localhost:5001/api/products/<ASIN>" | jq '.prices[] | {marketplace, basePrice, shippingPrice, totalPrice, lastChecked}'
# Then open https://www.amazon.<tld>/dp/<ASIN> and compare manually.
```

---

## How to use this registry

1. **Before merging:** answer the Permanent Questions out loud (or in the PR description). If any answer is ambiguous, the change is blocked until the registry is amended.
2. **When something on the site looks wrong:** find the invariant that should have been enforced. If there isn't one, add it. If there is one, treat the bug as an audit-log entry, not a one-off.
3. **Weekly:** run the verification matrix. Every "if different" branch is a bug; file an R-### entry.
4. **When intentionally relaxing an invariant:** edit the registry first, in the same PR as the code. Never silently weaken a rule.

The registry is the source of truth about what truth means here. Code is downstream.
