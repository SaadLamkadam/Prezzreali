# Implementation Guide

Step-by-step recipes for extending PrezzReali safely. Each recipe lists exactly which files to touch, in what order, and what tests to add.

---

## Recipe 1: Add a New Amazon Marketplace

Currently tracked: DE, IT, FR, ES. To add a new marketplace (e.g., NL for Netherlands):

### Files to edit

**Backend:**

1. `backend/src/routes/search.js`
   - Add `'NL'` to `TRACKED_MARKETPLACES`
   - Add `'NL': 'amazon.nl'` to `MARKETPLACE_DOMAINS`
   - Increment `SEARCH_CACHE_VERSION` (forces cache invalidation for old entries that don't include NL rows)
   - Update `MARKETPLACE_VERIFICATION_ORDER` with NL in the appropriate position

2. `backend/src/routes/products.js`
   - Add `'NL'` to `VALID_MARKETPLACES` (line ~102)
   - Add `'NL'` to `VALID_MARKETPLACE_SET` (line ~10)

3. `backend/src/services/productHydrator.js`
   - Add `'NL': 'www.amazon.nl'` to `MARKETPLACE_DOMAINS`
   - Test the extractor against a real NL product page

4. `backend/src/services/amazonSearch.js`
   - Add `'NL'` domain mapping

5. `backend/src/config/affiliate.js`
   - Add `AMAZON_AFFILIATE_TAG_NL` env var support
   - Update startup validation to require it in production

6. `backend/src/config/catalogSeeds.js`
   - Add seed URLs for amazon.nl category pages

**Frontend:**

7. `src/types/product.ts`
   - Add `'NL'` to `Marketplace` union type
   - Add to `MARKETPLACE_FLAGS`, `MARKETPLACE_NAMES`, `MARKETPLACE_DOMAINS`

8. `src/lib/maltaShippingRestrictions.ts`
   - Add any NL-specific shipping restriction patterns if needed

### Tests required

- Add NL to `validateMarketplaces` tests in `backend/src/routes/search.test.js`
- Add NL to the marketplace audit E2E test (`e2e/marketplace-audit.spec.ts`)
- Add NL to `backend/src/config/affiliate.test.js`
- Add at least one extraction regression fixture for a known NL ASIN

### Do not
- Add NL to `scrapeMarketplaces` default (DE+IT) without confirming scrape quality
- Set `SEARCH_CACHE_VERSION` manually — always increment from the current value

---

## Recipe 2: Add a New Product Field

To add a new field to the product document (e.g., `brandName`):

### Files to edit

1. **Backend — data layer:** `backend/src/routes/products.js`
   - Add to `validateProductInput` if it's required on admin create
   - Add to the document construction in `POST /api/products`
   - Add to `PUT /api/products/:asin` update whitelist

2. **Backend — search normalization:** `backend/src/routes/search.js`
   - Add to `normalizeProductForResponse` if it should be included in search results
   - Add to `normalizeMarketplacePrice` if it's a per-marketplace field

3. **Frontend — types:** `src/types/product.ts`
   - Add to the `Product` or `MarketplacePrice` interface

4. **Frontend — display:** `src/components/ProductCard.tsx` or relevant component
   - Add conditional display: always handle `undefined`/`null` — never assume the field exists on older catalog rows

5. **Documentation:** `docs/DATA_REGISTRY.md`
   - Add a full field entry following the existing schema

### Tests required
- Add to `src/components/ProductCard.test.tsx`: renders correctly when present; renders gracefully when missing
- Add to `backend/src/routes/products.test.js`: validates correctly on create

### Do not
- Assume older catalog documents have the new field (handle missing gracefully)
- Change `SEARCH_CACHE_VERSION` unless the new field affects search ranking or caching behavior

---

## Recipe 3: Add a New Price Source / Confidence Type

To add a new `DataConfidence` value (e.g., `'pa-api-v2'` for a new PA API version):

### Files to edit

1. **Frontend types:** `src/types/product.ts`
   - Add to `DataConfidence` union type

2. **Backend normalization:** `backend/src/routes/search.js:normalizeMarketplacePrice`
   - Determine if this source qualifies as a verified shipping source for I9 enforcement
   - If yes: add alongside `'confirmed'` and `'cart-simulated'` in the `verifiedShipping` check
   - If no: do not add — totalPrice must remain null

3. **Backend hydrator:** `backend/src/services/productHydrator.js`
   - Set `shippingPriceSource` to the new value when this source is used
   - Set `verificationTier` appropriately

4. **Frontend display:** `src/components/compare/VerificationMeter.tsx`
   - Map the new source to the correct trust badge

5. **Documentation:** `docs/DATA_REGISTRY.md`
   - Add to the Trust State Mapping table

### Tests required
- Add to `backend/src/engines/product-resolver.invariants.test.js`: new source does not produce `totalPrice` unless it qualifies as verified
- Add to `src/components/compare/CacheFreshnessChip.test.tsx`: new source maps to correct display label

### Do not
- Add a new source to the "verified shipping" list without confirming it actually produces Malta-confirmed data
- Skip updating the invariant test — it exists specifically to catch these mistakes

---

## Recipe 4: Change Ranking Logic

Ranking happens in two places: backend sort (primary) and frontend re-sort (secondary).

### Canonical ranking module (backend)

`backend/src/routes/search.js:600–766`

Key functions:
- `productTier(product)` — assigns tier 0/1/2 based on shipping confirmation state
- `cheapestTotal(product)` — finds cheapest confirmed `totalPrice` across marketplaces
- `rankProducts(a, b)` — comparator: tier first, then cheapest total, then marketplace count
- `rankProductsForQuery(query)` — adds relevance score layer on top of rankProducts
- `relevanceScore(product, query)` — token-matching score with accessory/refurb penalties

### Forbidden shortcuts
- Do not bypass `productTier` to surface unconfirmed products higher
- Do not rank by `basePrice` alone — this ignores Malta shipping and violates the core promise
- Do not rank stale products (freshnessScore=expired) equally to fresh ones without a penalty

### Delivery fee impact
- `totalPrice` (basePrice + shippingPrice) is the ranking field, not basePrice
- Products with confirmed `totalPrice` go to tier 0 and win

### Test cases required
- A product with confirmed shippingPrice must rank above a product with null shippingPrice, even if the latter has a lower basePrice
- A refurbished product must rank below a new product unless the user explicitly searched for refurbished
- An accessory (case, charger) must rank below the actual product unless the user searched for an accessory
- Tier 0 (confirmed Malta shipping) always beats tier 1 (pending shipping)

### Frontend ranking
`src/lib/searchScoring.ts` — `searchProducts`, `filterRelevantResults`, `relevanceScore`. Frontend re-ranks to account for client-side filter state. Must not contradict backend ranking for the unfiltered case.

---

## Recipe 5: Add a New Frontend Page

### Files to create/edit

1. **Create page component:** `src/pages/MyNewPage.tsx`
   - Must have loading state
   - Must have empty state
   - Must have error state
   - Must be mobile-responsive

2. **Register route:** `src/App.tsx`
   - Add `const MyNewPage = lazy(() => import("./pages/MyNewPage"))` with other lazy imports
   - Add `<Route path="/my-new-page" element={<MyNewPage />} />` above the `*` catch-all

3. **Add to route registry:** `docs/ROUTE_REGISTRY.md`
   - Add row to Frontend Routes table

4. **SEO meta:** If the page is public, add to `src/components/SEOHead.tsx` usage in the new page

5. **Sitemap:** If the page should be indexed, update `backend/src/routes/sitemap.js`

### Component requirements
- Must use `<Header />` and `<Footer />` for layout consistency
- Must wrap data fetching in `AppErrorBoundary`
- Must handle the "no data" case explicitly — never render an empty container silently

### Tests required
- Add a basic render test for the page component
- Add the route to `e2e/golden-path.spec.ts` navigation smoke test if it's a primary user flow

### Mobile requirements
- All content visible at 320px width
- No horizontal scroll
- Text readable at 16px base

---

## Recipe 6: Add Analytics or Telemetry

### Existing infrastructure
- Client-side event tracker: `src/lib/analyticsTracker.ts`
- Backend event collection: `backend/src/routes/analytics.js` (`POST /api/analytics`, `POST /api/analytics/batch`)
- Admin telemetry: `backend/src/routes/telemetry.js`

### Adding a new client event

1. Add the event name and type to `src/lib/analyticsTracker.ts`
2. Call the tracker from the relevant user interaction point
3. The event is batched and sent to `/api/analytics/batch`

### Privacy constraints
- Never include email addresses, ASIN user history, or personal identifiers in analytics events
- Event payloads: product ASIN, query string, marketplace, page position — these are non-PII
- Never log session tokens, auth cookies, or bearer tokens

### Event naming convention
`<noun>_<verb>`: e.g., `product_viewed`, `search_submitted`, `affiliate_clicked`, `recheck_triggered`

### Adding a new admin telemetry metric
1. Increment in-memory counter in the relevant service
2. Flush via `services/cacheMetrics.js` or `services/workerMetrics.js` (every 5 min cron)
3. Expose via `backend/src/routes/telemetry.js`

### Debugging usefulness requirement
Every analytics event must include enough context to reconstruct what the user was doing: at minimum `{query, asin, marketplace, resultPosition}` for product interactions.
