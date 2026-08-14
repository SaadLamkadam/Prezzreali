# Debugging Guide

Symptom-first debugging for PrezzReali. Each section maps a symptom to its likely cause and the shortest path to root cause.

---

## Backend non-responsive / `/health` hangs or never answers

**Most common cause:** the API process is blocked on a hanging dependency (typically MongoDB connect) **before** `app.listen` is reached. The PID exists but the port never opens.

**Diagnostic order:**
1. `lsof -i :5001` — is anything listening on the canonical backend port?
2. `ps aux | grep "node.*server.js" | grep -v grep` — is a node process up but stalled?
3. Tail the start-up log. If you see no `✓ Backend server running on port 5001`, the listen call was never reached.
4. Check Mongo reachability separately: `nc -zv <mongo-host> 27017`. If unreachable, the DB connect is the blocker.

**Verifying the contract is intact:**
- `backend/src/server.js` MUST call `app.listen(...)` before any `await connectDatabase`. Worker bring-up is deferred to `bringUpInfrastructure()` and fired with `void ...catch(...)`. If you see an `await connectDatabase()` before `app.listen`, that's the regression.
- `GET /health` must respond 200 even when Mongo is down. The body shows `db.ok: false` but the HTTP code stays 200.

**Verifying disabled workers don't spam:**
- With all worker flags false, the startup log must contain exactly one `⊘ ... disabled` line per worker — no repeated reconnect or queue-claim attempts.

**Inspect runtime worker mode:**
```bash
curl -s http://localhost:5001/health | jq .workerMode
cd backend && npm run worker:status
```

---

## App does not start (backend)

**Likely causes:**
1. Missing required env vars (`MONGODB_URI`, `ADMIN_SECRET`, `AMAZON_AFFILIATE_TAG_*`)
2. MongoDB connection failure
3. Malta egress config invalid (`PROXY_*` vars missing in production without `ALLOW_NON_MALTA_EGRESS=true`)
4. Dev server running on wrong port (must be 5001; Vite proxy hardwired to it)

**Files to inspect:**
- `backend/src/server.js:283` — startup sequence
- `backend/src/config/maltaEgress.js` — egress assertion
- `backend/src/config/affiliate.js` — affiliate tag validation
- `backend/src/db/connection.js` — MongoDB connection

**Commands to run:**
```bash
cd backend && node src/server.js 2>&1 | head -50
```

**Expected output on clean start:**
```
✓ Connected to MongoDB
✓ Backend server running on port 5001
```

**Common fixes:**
- Set `ALLOW_NON_MALTA_EGRESS=true` for local dev without a Malta proxy
- Set `SKIP_DB=true` for unit tests (forbidden in production)
- Ensure all 4 `AMAZON_AFFILIATE_TAG_*` vars are set (use `AMAZON_AFFILIATE_TAG_DE=dev-placeholder` in dev)

---

## App does not start (frontend)

**Likely causes:**
1. Backend not running (Vite proxy fails silently)
2. Node version mismatch (check `.nvmrc`)
3. Missing `node_modules`

**Commands:**
```bash
node --version   # must match .nvmrc
pnpm install
pnpm dev
```

**Common fixes:**
- Start backend first (`cd backend && node src/server.js`)
- Run `nvm use` to switch to the correct Node version

---

## Search returns no results

**Likely causes:**
1. Query is too short (<2 chars) or contains HTML/control characters → 400 validation error
2. Catalog has no matching products and scrape is disabled (`ENABLE_SCRAPER=false`)
3. Amazon scrape returning CAPTCHA for all marketplaces
4. Search cache version mismatch (stale cache silently missed)

**Files to inspect:**
- `backend/src/routes/search.js:150` — validateQuery
- `backend/src/routes/search.js:1153` — main GET handler (mode selection logic)
- `backend/src/services/amazonSearch.js` — scrape execution

**Data flow to check:**
1. What mode did the API return? Check `response.mode` in Network tab.
2. `mode: "amazon-search"` means no catalog match AND scrape returned empty/failed.
3. Check `blockedMarketplaces` and `failedMarketplaces` in response.
4. Query `search_cache` for the query: `db.search_cache.findOne({query: "iphone"})`.
5. Check circuit breaker: is any marketplace blocked?

**Logging points:**
- Backend logs `'Search returned no results'` with `{q}` when logging to `search_misses`.
- Check `search_misses` collection: `db.search_misses.find({query: "iphone"})`.

**Common fixes:**
- If scraper blocked: wait for circuit breaker cooldown, or restart session warmer.
- If CAPTCHA: Malta egress proxy may be flagged. Rotate proxy or IP.
- If cache miss: the version in `search_cache` documents is `< 4`. They are stale; next live scrape will update them.

---

## Prices appear wrong or missing

**Likely causes:**
1. `needsHydration: true` — price is still pending from a search scrape, real Malta data not yet fetched
2. `shippingPrice: null` — Malta shipping is hidden until checkout on this listing
3. `availabilityStatus: "no_malta_shipping"` — product doesn't ship to Malta
4. Amazon DOM changed, extractor returns wrong selectors → null prices

**Files to inspect:**
- `backend/src/services/productHydrator.js` — extraction logic
- `backend/src/routes/search.js:296` — `normalizeMarketplacePrice` (where I9 is enforced)
- `src/types/product.ts:90` — MarketplacePrice interface

**Validation rules to check:**
- `totalPrice` is null unless `shippingPriceSource === 'confirmed' || 'cart-simulated'`
- `hard_unavailable` ⇒ basePrice, shippingPrice, totalPrice all null
- `no_malta_shipping` ⇒ basePrice may be set, shippingPrice/totalPrice null

**Commands:**
```bash
# Check what the hydrator extracted for a specific product
db.products.findOne({asin: "B0D5L3NQJX"}, {prices: 1})
# Check if any hydration jobs are pending/failed
db.refresh_jobs.find({asin: "B0D5L3NQJX"}).sort({createdAt: -1})
```

**Common fixes:**
- If prices null after hydration: enable `DUMP_HYDRATION_FAILURES=1`, trigger rehydration, inspect captured HTML.
- If wrong price extracted: add a regression fixture to `services/__fixtures__/extraction/` and update the extractor.

---

## Cheapest result looks wrong

**Likely causes:**
1. Ranking includes unconfirmed/estimated shipping in totalPrice (I9 violation)
2. Products sorted by `totalPrice: null` ahead of products with confirmed totals (tier mismatch)
3. Stale cached products ranking above fresh confirmed ones

**Ranking logic location:**
- Backend: `routes/search.js:600` — `rankProducts`, `productTier`, `cheapestTotal`, `rankProductsForQuery`
- Frontend secondary pass: `src/lib/searchScoring.ts`

**Delivery fee logic:**
- `totalPrice` is the ranking field for Malta buyers
- If `totalPrice: null`, product goes to tier 1 (pending) not tier 0 (confirmed)
- Tier 0 (confirmed Malta shipping) always ranks above tier 1 (pending)

**Tests to run:**
```bash
pnpm --filter backend test -- search.test.js
pnpm test -- src/lib/searchScoring.test.ts
```

**Common fixes:**
- If I9 is violated (totalPrice set with estimated shipping): add a unit test to `routes/search.test.js` covering this case, then fix the normalizeMarketplacePrice call.

---

## UI shows stale price as fresh

**Likely causes:**
1. `freshnessScore` not being computed (old cache entry missing the field)
2. `lastChecked` date not updated after hydration
3. Frontend not reading `freshnessScore` from API response

**Trust-state assignment:**
- `freshnessScore` is computed at API response time in `normalizeMarketplacePrice` (search.js:319)
- Bands: fresh (<30min), ok (<90min), stale (<180min), expired (≥180min)

**Freshness calculation:**
```js
const ageMinutes = (now.getTime() - lastChecked.getTime()) / 60000;
```

**Display component:**
- `src/components/compare/CacheFreshnessChip.tsx`

**Tests to run:**
```bash
pnpm test -- CacheFreshnessChip
```

**Common fixes:**
- Check that `lastChecked` is being updated by the worker after hydration.
- Check that the frontend is reading `price.freshnessScore` from the API response, not computing it client-side.

---

## Mobile layout broken

**Likely causes:**
1. Flex/grid overflow on narrow viewports
2. `useIsMobile` hook breakpoint mismatch
3. Filter drawer not rendering in mobile mode

**Components to inspect:**
- `src/hooks/use-mobile.tsx` — breakpoint (768px)
- `src/components/SearchFilters.tsx` — mobile drawer
- `src/components/ProductCard.tsx` — card layout

**Responsive breakpoints:**
- Mobile: <768px (Tailwind: `md:`)
- Tablet: 768–1024px
- Desktop: >1024px

**Manual test steps:**
1. Open Chrome DevTools → Device emulation → iPhone 15 Pro (390px)
2. Navigate to `/compare?q=iphone`
3. Verify: no horizontal scroll, all prices visible, filter button works, "Load more" is reachable

**E2E tests:**
```bash
pnpm exec playwright test e2e/mobile-iphone.spec.ts
pnpm exec playwright test e2e/visual-regression.spec.ts
```

---

## Hydration not completing (rows stuck as "Verifying...")

**Likely causes:**
1. Worker not running (check `backend/.dev-server.pid` or Railway logs)
2. Marketplace blocked by circuit breaker
3. Malta egress proxy not configured → Amazon returns non-Malta prices or blocks
4. All retries exhausted (job status `failed`)

**Files to inspect:**
- `backend/src/workers/refreshWorker.js` — main worker loop
- `backend/src/services/amazonSession.js` — circuit breaker state
- `backend/src/services/productHydrator.js` — extraction

**Commands:**
```bash
# Check pending/stuck jobs
db.refresh_jobs.countDocuments({status: "pending"})
db.refresh_jobs.countDocuments({status: "in_progress"})
db.refresh_jobs.find({status: "failed"}).sort({updatedAt: -1}).limit(5)

# Check circuit breaker (in-memory, only accessible via logs)
grep "circuit" /path/to/backend/logs

# Run canary check manually
node backend/src/scripts/check-baselines.js
```

**Common fixes:**
- If circuit breaker open: wait for cooldown, or restart server (resets in-memory state).
- If jobs stuck `in_progress`: `reclaimStuck()` runs on server start. Restart server.
- If no Malta proxy: set `ALLOW_NON_MALTA_EGRESS=true` for dev. In production, configure `PROXY_*` vars.

---

## Affiliate links broken or missing

**Likely causes:**
1. Missing `AMAZON_AFFILIATE_TAG_*` env var
2. `affiliate_configs` collection has wrong or disabled config
3. URL constructed with wrong marketplace domain

**Files to inspect:**
- `backend/src/config/affiliate.js` — tag source
- `backend/src/routes/affiliate.js` — config CRUD
- `backend/src/routes/search.js:337` — affiliateUrl construction

**Commands:**
```bash
node backend/src/scripts/check-affiliate.js
node backend/src/scripts/check-affiliate-live.js
bash scripts/verify-affiliate.sh
```

---

## Worker metrics / cron health check failing

**Likely causes:**
1. Cron not registered (SKIP_CRON=true)
2. `cron_runs` collection not being written

**Commands:**
```bash
# Check recent cron runs
db.cron_runs.find().sort({finishedAt: -1}).limit(20)

# Run cron health check manually
node -e "
  import('./backend/src/cron/cronHealthCheck.js').then(m => m.runCronHealthCheck())
"
```

---

## Canary check failing

**Likely causes:**
1. Amazon DOM changed (extractor returns null for known ASIN)
2. Malta egress proxy returning wrong geolocation
3. Circuit breaker open on that marketplace

**Commands:**
```bash
node backend/src/scripts/check-baselines.js
# Or trigger canary manually:
node -e "
  import('./backend/src/services/canaryCheck.js').then(m => m.runCanaryCheck('DE'))
"
```

If canary returns null basePrice, run with `DUMP_HYDRATION_FAILURES=1` and inspect the captured HTML in `backend/dev-captures/`.

---

## Amazon IT or ES shows "Shipping not stated" when shipping is visible on the page

This symptom means the extractor ran but found no price. Two distinct failure modes have been confirmed in production.

### Failure mode A — Locale keyword absent from a pattern

**Symptom:** `shippingOutcome: 'regex_miss'`, `shippingFailureReason: 'LOCALE_PATTERN_MISS'`, `hasShippingText: true` in backend log.

**Meaning:** The extractor found the delivery-block text, but none of Pattern A/B/C matched. A locale-specific keyword (`entrega`, `consegna`, a new Amazon wording) is absent from the regex.

**How to diagnose:**
```bash
DUMP_HYDRATION_FAILURES=1 node -e "
  import('./backend/src/services/productHydrator.js').then(m =>
    m.hydrate('B0EXAMPLE', 'IT').then(r => console.log(JSON.stringify(r, null, 2)))
  )
"
# HTML captured in backend/dev-captures/<asin>-IT-*.html
# Search for the shipping block: grep -i "consegna\|spedizione\|entrega\|envío" <file>
```

**Fix:** Add the missing keyword to Pattern A, Pattern B, Pattern C, and (if it is a delivery label) to the `isCrossBorderMalta` guard whitelist in `backend/src/services/productHydrator.js`. Add a regression test before committing.

**Locale vocabulary reference:**
| Locale | Keywords that must appear in all three patterns |
|--------|------------------------------------------------|
| DE | `Lieferung`, `Versand`, `Versandkosten` |
| FR | `livraison`, `frais de port` |
| IT | `Spedizione`, `Consegna` |
| ES | `Envío`, `Entrega` (`entrega(?:\s+[a-zA-ZÀ-ž]+)*` in Pattern B for destination phrases) |

### Failure mode B — isCrossBorderMalta guard suppresses a valid Pattern A match

**Symptom:** `shippingOutcome: 'regex_miss'`, log shows Pattern A fired (if adding debug), but `isCrossBorderMalta` guard condition evaluated to `true` and no explicit shipping label was found in the guard whitelist.

**Meaning:** Pattern A matched a price before a delivery keyword (e.g. `€9,99 consegna Tuesday`). The guard then asks "is there an explicit shipping label in this text?" If the delivery keyword (`consegna`, `entrega`) is not in the guard's label whitelist `/(shipping|versand|spedizione|envío|consegna|entrega|frais)/i`, the match is suppressed.

**Fix:** Add the keyword to the `isCrossBorderMalta` guard whitelist at `productHydrator.js` line ~303. Add a test asserting that `€9,99 <keyword> Tuesday, 7 May` returns 9.99 when `maltaContextConfirmed = true`.

### Checking shipping failure reason in production logs

```bash
# Railway: search logs for a specific ASIN
railway logs --filter "shippingFailureReason" | grep "LOCALE_PATTERN_MISS"

# Local dev with SKIP_DB=true
SKIP_DB=true ALLOW_NON_MALTA_EGRESS=true LOG_LEVEL=debug node backend/src/server.js
# Then POST /api/search?q=... and watch stdout for "Shipping extraction outcome"
```

The `shippingFailureReason` field values and their meanings:
| Value | Meaning |
|-------|---------|
| `LOCALE_PATTERN_MISS` | Delivery text was present but no pattern matched — add the keyword |
| `SHIPPING_NODE_NOT_FOUND` | DOM delivery block not found at all — selector may have changed |
| `NO_BUYBOX_PRICE` | No base price found — product may be unavailable |
| `DELIVERY_TO_MALTA_NOT_CONFIRMED` | `maltaContextConfirmed = false` — Malta session not established |
| `UNVERIFIED_FALLBACK_SOURCE` | Shipping from fallback, not primary extraction |
| `UNKNOWN` | Unexpected `shippingOutcome` value — check productHydrator.js |
