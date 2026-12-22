# Product Info Pipeline: Item → Price → Delivery → Recheck → Ready

## Visual Overview

```mermaid
flowchart TD
    A[ASIN + Marketplace] --> B[Item Identification]
    B --> C{In catalog?}
    C -- No --> D[Create placeholder row]
    C -- Yes --> E[Price Hydration]
    D --> E
    E --> F[Scrape Amazon PDP\nMalta egress context]
    F --> G{Parse OK?}
    G -- No --> H[markRowVerificationFailed\nDUMP_HYDRATION_FAILURES?]
    G -- Yes --> I[Extract: basePrice\nshippingPrice / source\navailabilityStatus\ndeliveryEstimate]
    I --> J{shippingPriceSource\nverified?}
    J -- confirmed / cart-simulated --> K[Write totalPrice ✓]
    J -- inferred / estimated / null --> L[Write totalPrice = null\nI9 enforced]
    K --> M[products.prices\[\] written]
    L --> M
    M --> N[API Response Construction\nI9 gate · freshnessScore · affiliateUrl]
    N --> O[ProductCard.tsx\nUI Rendering]
    O --> P{User rechecks?}
    P -- Yes --> Q[force=true job\nrefresh_jobs queue]
    Q --> E
```

---

## End-to-End Data Flow

```
┌─────────────────────────────────────────────────────────────────┐
│ 1. ITEM IDENTIFICATION                                          │
├─────────────────────────────────────────────────────────────────┤
│ Input: ASIN + Marketplace (DE, FR, IT, ES)                      │
│ Source: User search, URL param, discovery engine                │
│ Output: Product ID in catalog (or created as placeholder)       │
│                                                                  │
│ Key files:                                                       │
│  - backend/src/routes/search.js:88-120 (query normalization)    │
│  - backend/src/services/discoveryEngine.js (ASIN extraction)    │
└─────────────────────────────────────────────────────────────────┘
                              ↓
┌─────────────────────────────────────────────────────────────────┐
│ 2. PRICE HYDRATION (Scraper → Database)                         │
├─────────────────────────────────────────────────────────────────┤
│ Triggered by:                                                    │
│   a) Background refresh jobs (every hour per marketplace)        │
│   b) User manual recheck (force=true)                            │
│                                                                  │
│ Flow:                                                            │
│   1. refreshWorker.js:processHydrationJob()                      │
│   2. Check freshness skip (shouldSkipAsFresh)                    │
│      - OFFER_FRESH_MS = 60 minutes (background only)             │
│      - force=true bypasses this check                            │
│   3. productHydrator.js:hydrate()                                │
│      - Fetch Amazon PDP with Malta context (amazonSession.js)    │
│      - Parse basePrice from product price display                │
│      - Extract shippingPrice from delivery message blocks        │
│      - Determine availabilityStatus (available/restricted/etc)   │
│      - Extract deliveryEstimate (date range)                     │
│   4. Apply I9 invariant:                                         │
│      - Only confirmed/cart-simulated shipping gets totalPrice    │
│      - Estimated shipping stays null (shippingPriceSource=*)     │
│   5. Write to products.prices[] array                            │
│      - One row per marketplace                                   │
│                                                                  │
│ Key files:                                                       │
│  - backend/src/workers/refreshWorker.js:94-193 (main flow)      │
│  - backend/src/services/productHydrator.js (extraction)          │
│  - backend/src/services/freshnessPolicy.js (OFFER_FRESH_MS)     │
│  - backend/src/config/maltaEgress.js (routing through Malta)    │
└─────────────────────────────────────────────────────────────────┘
                              ↓
┌─────────────────────────────────────────────────────────────────┐
│ 3. DELIVERY STATUS DETERMINATION                                 │
├─────────────────────────────────────────────────────────────────┤
│ Availability values (availabilityStatus):                        │
│   - "available"         → In stock, can order                    │
│   - "restricted"        → Low stock (rare cases)                 │
│   - "no_malta_shipping" → Won't ship to Malta                    │
│   - "hard_unavailable"  → Out of stock or delisted              │
│   - "not_sold_here"     → Not sold on this marketplace           │
│                                                                  │
│ Shipping source → UI display (I9 enforcement):                   │
│   VERIFIED: write totalPrice ✓                                   │
│     - 'confirmed'       → Full "Total €X delivered to Malta"    │
│     - 'cart-simulated'  → Full "Total €X delivered to Malta"    │
│                                                                  │
│   ESTIMATED: totalPrice = null ❌ (I9)                           │
│     - 'inferred'        → "from €X" (base only)                 │
│     - 'marketplace-inferred' → "from €X" (base only)             │
│     - 'weight-tariff-estimated' → "from €X" (base only)         │
│     - 'crowdsourced-click' → "from €X" (base only)              │
│                                                                  │
│   NULL → No delivery info (show "Shipping not stated")           │
│                                                                  │
│ I9 rule: Only confirmed/cart-simulated allowed with totalPrice  │
│                                                                  │
│ Key files:                                                       │
│  - backend/src/services/productHydrator.js:127-165 (extraction) │
│  - backend/src/config/maltaEgress.js (Malta context routing)    │
│  - backend/src/routes/search.js:295-323 (API response I9 gate)  │
└─────────────────────────────────────────────────────────────────┘
                              ↓
┌─────────────────────────────────────────────────────────────────┐
│ 4. API RESPONSE CONSTRUCTION (Database → Client)                │
├─────────────────────────────────────────────────────────────────┤
│ Query: /api/search?q=<asin>&marketplace=<DE/FR/IT/ES>           │
│                                                                  │
│ Response building (routes/search.js:295-340):                   │
│   1. normalizeMarketplacePrice() for each marketplace            │
│      - Fetch from products.prices[] array                        │
│      - Calculate age in minutes (freshnessScore)                 │
│      - ENFORCE I9: discard totalPrice if shipping is estimated   │
│   2. Build response envelope:                                    │
│      {                                                           │
│        marketplace: 'DE',                                        │
│        basePrice: 54.58,                                         │
│        shippingPrice: 12.02 (if verified)                        │
│        totalPrice: 66.60 (if verified shipping)                  │
│        availabilityStatus: 'available',                          │
│        deliveryEstimate: '8-14 May',                             │
│        freshnessScore: 'fresh|ok|stale|expired',                │
│        ageMinutes: 5,                                            │
│        affiliateUrl: (with tag)                                  │
│      }                                                           │
│   3. Aggregate across marketplaces                               │
│   4. Sort by lowest total (or per user filter)                   │
│                                                                  │
│ Key files:                                                       │
│  - backend/src/routes/search.js:295-340 (normalization)         │
│  - backend/src/routes/search.js:88-180 (query handler)          │
└─────────────────────────────────────────────────────────────────┘
                              ↓
┌─────────────────────────────────────────────────────────────────┐
│ 5. RECHECK TRIGGER (User-Initiated)                             │
├─────────────────────────────────────────────────────────────────┤
│ Button: "Recheck all" or "Check other sellers"                  │
│                                                                  │
│ Flow (routes/products.js:POST /api/products/:asin/recheck):     │
│   1. Find product by ASIN                                        │
│   2. For each marketplace:                                       │
│      - Create refresh job with force=true                        │
│      - Job enqueued to refresh_jobs collection                   │
│   3. Return 202 (Accepted) to client                             │
│      { success: true, recheckInProgress: true }                  │
│                                                                  │
│ Background processing (refreshWorker.js:223-262):               │
│   1. Claim job (force=true skips freshness check)                │
│   2. Execute processHydrationJob()                               │
│   3. Mark complete() when done                                   │
│   4. Job failure → automatic retry (max 3× by default)           │
│   5. Terminal failure → markRowVerificationFailed() (shows UI)   │
│                                                                  │
│ Key files:                                                       │
│  - backend/src/routes/products.js:120-160 (recheck endpoint)    │
│  - backend/src/services/refreshQueue.js (job management)        │
│  - backend/src/workers/refreshWorker.js:223-262 (processing)    │
└─────────────────────────────────────────────────────────────────┘
                              ↓
┌─────────────────────────────────────────────────────────────────┐
│ 6. VALIDATION & DISPLAY (Ready State)                            │
├─────────────────────────────────────────────────────────────────┤
│ TRUTH_REGISTRY Invariant Checks (before returning to UI):       │
│                                                                  │
│   I9: No totalPrice with estimated shipping                      │
│        ✓ Enforced in routes/search.js:309-311                    │
│        ✗ Detected in DB by check:invariants (cleanup pending)    │
│                                                                  │
│   I2: All affiliate links have price/shipping data               │
│   I3: All confirmed rows refreshed within 24h                    │
│   I8: No dev-placeholder affiliate tags in production            │
│   I1: All totalPrice = basePrice + shippingPrice                │
│                                                                  │
│ Frontend display (ProductCard.tsx):                              │
│   - basePrice always shown                                       │
│   - shippingPrice shown only if verified                         │
│   - totalPrice shown only if basePrice + verified shipping       │
│   - availabilityStatus colored badge                             │
│   - Stale data (>180min) prefixed with ~ and muted              │
│   - Recheck button enabled if age > 30min                        │
│                                                                  │
│ Key files:                                                       │
│  - backend/src/scripts/check-invariants.js (validation)          │
│  - src/components/ProductCard.tsx (UI rendering)                 │
│  - backend/src/routes/search.js (I9 enforcement)                 │
└─────────────────────────────────────────────────────────────────┘
```

## Freshness Timeline

```
Last checked:
├─ 0-30 min  → freshnessScore="fresh"      ✓ Show as current
├─ 30-90 min → freshnessScore="ok"         ✓ Show with disclaimer
├─ 90-180 min→ freshnessScore="stale"      ⚠ Prefix with ~
└─ >180 min  → freshnessScore="expired"    ⚠ Prefix with ~ + muted + age

Background refresh (auto):
  - Skipped if <1h old (OFFER_FRESH_MS)
  - Runs every 60 min for products in home/popular queries
  - Respects 3-concurrent-per-marketplace rate limit

Manual recheck (user):
  - Skips freshness check (force=true)
  - Fetches immediately from Amazon
  - Shows in-progress spinner until worker processes
```

## Current Known Issues

1. **Stale prices in display**
   - Products not rechecked in >30 min may have prices up to 30 min old (OFFER_FRESH_MS)
   - Background worker respects this to avoid hammering Amazon (rate-limit guard)
   - **Solution:** User clicks "Recheck all" button (enabled when age > 30 min) to force immediate update

2. **I9 violations in database** (23 rows detected, 2026-05-04)
   - Pre-2026-05-04 rows have `shippingPriceSource='inferred'` + non-null `totalPrice`
   - **Current:** API response layer (`search.js:309-311`) enforces I9 on output — no violations reach UI
   - **Pending:** Backfill database rows to clean up violations
   - **No user impact:** Invariant enforced at response time
   
   **Cleanup command (safe to run at any time):**
   ```js
   use("malta-price-compare");
   db.products.updateMany(
     {},
     { $set: { "prices.$[bad].totalPrice": null, "prices.$[bad].affiliateUrl": null } },
     { arrayFilters: [{
       "bad.totalPrice": { $ne: null },
       "bad.shippingPriceSource": { $in: ["inferred", "marketplace-inferred", "weight-tariff-estimated", "crowdsourced-click"] }
     }] }
   );
   ```

## Environment Variables

| Variable | Default | Purpose |
|----------|---------|---------|
| `ENABLE_SCRAPER` | `true` | Enable/disable background Amazon scraping |
| `ALLOW_NON_MALTA_EGRESS` | `false` | If `true`, scraper may not route through Malta — **never enable in production** |
| `SKIP_CRON` | `false` | Skip background refresh cron jobs |
| `SKIP_SEARCH_REFRESH` | `false` | Skip hot-query cache warming |
| `DUMP_HYDRATION_FAILURES` | `false` | Save raw HTML of failed hydrations to `dev-captures/` |
| `OFFER_FRESH_MS` | `1800000` (30 min) | Background freshness threshold — rows younger than this are skipped |
| `MAX_CONCURRENT_PER_MARKETPLACE` | `3` | Worker concurrency cap per marketplace (rate-limit guard) |
