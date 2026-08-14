# Price Freshness Improvement Plan

## Problem

Current state: `OFFER_FRESH_MS = 60 minutes` (hardcoded in freshnessPolicy.js)

After a product is scraped once:
- Worker skips re-hydration for 60 minutes (even if Amazon prices change)
- UI shows stale prices with a ~ prefix only after 180+ minutes
- Users must manually click "Recheck all" to force an update

**Impact:** Product prices can drift from reality for up to 1 hour without user action.

**Example:**
- 12:00 — Product scraped: €54.58 (from cache)
- 12:30 — Amazon price changes to €64.40 (real price)
- 12:45 — User sees app showing €54.58 (stale)
- 13:00 — Worker finally re-scrapes (OFFER_FRESH_MS expired)

## Root Cause

The 1-hour freshness window is conservative to avoid:
- WAF rate-limiting from Amazon
- Excessive load on Mercury proxy
- Waste of API quota

But it sacrifices accuracy for load control.

---

## Solution: Product-Tier Refresh Strategy

Instead of a fixed 60-minute window, implement dynamic refresh rates based on product popularity:

### Tier Definitions

| Tier | Traffic | OFFER_FRESH_MS | Use Case |
|------|---------|---|---|
| **HOT** | >100 views/day | 10 min | Trending, deal page |
| **WARM** | 10-100 views/day | 30 min | Regular search results |
| **COLD** | <10 views/day | 60 min | Tail catalog |

### Implementation Steps

1. **Track view frequency** (backend/src/services/productMetrics.js)
   ```javascript
   // Record view on /api/search?q=ASIN&mp=DE
   // Count views per product-marketplace pair
   // Re-tier products every 15 minutes (cron)
   ```

2. **Update refreshWorker** (backend/src/workers/refreshWorker.js:35-44)
   ```javascript
   export function shouldSkipAsFresh(job, row, now = Date.now()) {
     // ...existing checks...
     const tier = getTierForProduct(job.asin); // NEW
     const freshMs = TIER_FRESH_MS[tier]; // NEW
     return now - lastChecked < freshMs; // Use tier-specific timeout
   }
   ```

3. **Store tier info** (MongoDB products collection)
   ```javascript
   {
     asin: "B07B52FVHW",
     tier: "WARM", // or HOT, COLD
     tieredAt: ISODate("2026-05-04T12:45:00Z"),
     prices: [...]
   }
   ```

4. **Cron job for re-tiering** (backend/src/cron/index.js)
   ```javascript
   // Every 15 min: aggregate view counts, update tier field
   // Products promoted from COLD→WARM→HOT on demand
   ```

### Fallback: Simple Reduction (If Tiering Is Too Complex)

If product-tier tracking adds too much complexity, just reduce the window:

```javascript
// Option A: Conservative reduction
export const OFFER_FRESH_MS = 30 * 60 * 1000; // 30 min instead of 60

// Option B: Very conservative (for highly volatile products)
export const OFFER_FRESH_MS = 15 * 60 * 1000; // 15 min
```

**Risk assessment:**
- 15 min: ~4 hydrations/product/hour → ~3.2k/day for 200-product catalog → **manageable**
- 10 min: ~6 hydrations/product/hour → ~4.8k/day → **tight, monitor WAF**
- 5 min: ~12 hydrations/product/hour → ~9.6k/day → **likely triggers rate limits**

---

## Monitoring

If changing OFFER_FRESH_MS, watch these metrics:

1. **Worker health** (check /api/admin/telemetry/worker)
   - Hydration success rate (should stay >95%)
   - Avg latency per marketplace (watch for slowdowns)

2. **Amazon rate limits** (check circuit breaker state)
   - `recordMarketplaceFailure()` count (should stay <5/hr)
   - Circuit breaker dark periods (should be rare)

3. **Database load**
   - Write throughput on products.prices[] (monitor Mongo)
   - CPU usage on refresh worker pod

---

## Recommendation

**Phase 1 (immediate):** Reduce OFFER_FRESH_MS from 60 min → 30 min  
- Low complexity, immediate relief  
- Monitor for 24h, if WAF issues appear, revert to 45 min  

**Phase 2 (optional):** Implement product-tier refresh if Phase 1 causes rate limits  
- More sophisticated, better long-term solution  
- Worth the complexity if we grow to 10k+ products

---

## Current Workaround for Users

Until freshness policy is improved:
1. Click **"Recheck all"** to force immediate re-scrape (bypasses freshness cache)
2. Prices marked with ~ are >180 min old — should definitely recheck
3. Recheck button is available whenever age > 30 min
