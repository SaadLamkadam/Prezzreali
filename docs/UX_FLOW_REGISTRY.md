# UX Flow Registry

Documents every user-facing flow: what the user sees, what the system does, what states are possible, and what can go wrong.

---

## Flow 1: Landing Page

**Route:** `/`  
**Component:** `src/pages/Index.tsx`

### Happy path
1. User lands on page.
2. HeroStats component shows catalog stats (pulled from `/api/stats`).
3. FeaturedDeals shows up to N products with confirmed Malta delivery (fetched from `/api/products?deals=true`).
4. Each deal shows: product image, title, cheapest confirmed total price, which marketplace.
5. "Compare prices" on each deal links to `/product/:asin`.
6. User can also use the search bar (SearchBar component) which navigates to `/compare?q=<query>`.

### Stats Truth (I-COPY-02)

HeroStats renders three eyebrow labels. Each is derived at render time from the `statsTruth` block returned by `/api/stats`:

- **ASIN count eyebrow** — driven by `statsTruth.asinCountSource`. Default label: "Partial catalog". Only flips to "Tracked catalog" or "Cached catalog" if the source is explicitly `live` or `cached`. Never "Live catalog" while the underlying count includes stale rows.
- **Offer count eyebrow** — driven by `statsTruth.deliveryCountMeaning`. Default label: "Delivery status varies". "Malta-deliverable (confirmed)" appears only when the meaning is `confirmed_malta_delivery`.
- **Refresh eyebrow** — driven by `statsTruth.lastRefreshStatus`. Threshold for stale: 600 seconds (10 minutes). States: `fresh` → "Last successful refresh"; `stale` → "Stats may be stale"; `unknown` or `statsTruth` absent → "Refresh status unknown".

Stale state styling is calm and informational — no animation, no alarming color. The product never implies certainty the data does not support.

### Empty state
If `/api/products?deals=true` returns 0 results: FeaturedDeals renders empty/placeholder state.  
If `/api/stats` fails: HeroStats falls back to static copy.

### Error state
If the API fails: AppErrorBoundary catches and shows a generic error fallback.

---

## Flow 2: Search and Compare

**Route:** `/compare?q=<query>`  
**Component:** `src/pages/Compare.tsx`

### Mode transitions
Compare has 4 modes: `default`, `discovery-exploration`, `discovery-transition`, `comparison`.

The common mode is `comparison` (standard search result view).

### Search submit interaction state (INV-UX-SEARCH-001)

While a search is in flight, the button is disabled, shows a spinner and "Checking…" label, and both click and Enter are blocked. A generation counter (`searchGenRef`) prevents stale ASIN responses from overwriting newer query results.

### Happy path — cached results
1. User types query, navigates to `/compare?q=iphone`.
2. API call to `/api/search?q=iphone` returns `mode: "scraped-cached"` with hydrated products.
3. Results render immediately.
4. Some rows may still have `needsHydration: true` (pending Malta shipping).
5. `useCompareSearchPolling` / `useHydrationStream` polls `/api/search/status` for updates.
6. As worker hydrates rows, pending rows flip to confirmed data.
7. VerificationMeter shows progress (N/total rows confirmed).
8. When all rows hydrated or timeout reached: polling stops.

### Happy path — live scrape
1. Query has no cache, no catalog match.
2. API scrapes DE+IT Amazon pages.
3. Returns products with `needsHydration: true` on all rows (search result prices only, no Malta shipping).
4. Worker begins hydrating in background.
5. UI shows "Verifying Malta prices…" per row.
6. Hydration completes within the budget window (see `src/lib/verification/budget.ts`).

### Degraded mode
1. Live scrape fails AND stale cache exists.
2. API returns `degraded: true` with stale products.
3. `DegradedBanner` component appears: "Amazon may be slow — showing last known prices".
4. Stale `freshnessScore` badges appear on price rows.

### ASIN query flow
1. User pastes `B0D5L3NQJX` or an Amazon URL.
2. `canonicalizeAmazonInput` (in `src/lib/amazonUrl.ts`) extracts the ASIN.
3. Compare redirects to `/product/:asin`.
4. Product page does an exact ASIN lookup through `/api/products/:asin`.
5. If not in catalog: product-specific missing state appears. It must not render generic “0 matches.”

### No results
1. Search returns `mode: "amazon-search"` (no products, no cache).
2. `NoResultsBlock` component renders.
3. `AmazonSearchFallback` shows affiliate search links for DE/IT/FR/ES.
4. User can click to search Amazon directly (affiliate-tagged).

### Load More
1. User scrolls to end of result list.
2. "Load more" button appears if `pagination.hasMore = true`.
3. Click calls `/api/search/expand?q=...&cursor=<nextCursor>`.
4. If offset exceeds scraped pages and `scrapedPages < 5`, backend scrapes next Amazon page lazily.
5. New results appended to existing list.

---

## Flow 3: Product Detail

**Route:** `/product/:asin`  
**Component:** `src/pages/Product.tsx`

### Happy path
1. User navigates from a homepage CompactOfferCard "Compare prices" CTA or a valid ASIN search.
2. `asin` is the 10-character Amazon identity key.
3. Fetches product data from `/api/products/:asin`.
4. Shows a decision-table layout with one row each for Amazon.de, Amazon.it, Amazon.fr, and Amazon.es.
5. Each row shows item price, shipping, delivered total when confirmed, delivery state, confidence, freshness, failure reason, source method, and "Open on Amazon."
6. Missing marketplace rows remain visible as "No offer found yet" rather than disappearing.

### Missing product
If ASIN not found: “This product is not in our catalog yet.” Product existence is not denied.

### Invalid ASIN
Invalid route values show “This does not look like a valid Amazon ASIN.” No product lookup is attempted.

### Lookup failure
Unexpected API failures show “We could not check this product right now.” with a recovery action.

### Pending hydration
If product has `needsHydration: true` rows: shows pending indicators.  
User can click "Check other sellers" → calls `/api/products/:asin/rehydrate` → triggers fresh hydration.

---

## Flow 4: User-Triggered Recheck

**Trigger:** "Check other sellers" / "Recheck" button on a stale or pending row.  
**Endpoint:** `POST /api/products/:asin/rehydrate`

1. Button calls rehydrate endpoint (rate-limited: 10/min/IP).
2. Backend marks affected price rows as `needsHydration: true` and `source: "user-verification-requested"`.
3. HIGH-priority hydration job enqueued for each target marketplace.
4. Frontend polls `/api/search/status` or listens on `/api/search/stream`.
5. Worker processes job (usually within seconds on a fresh session).
6. Price row updates with confirmed Malta data.
7. UI flashes updated row (RowFlash component).

---

## Flow 5: Price Alert Signup

**Component:** `src/components/ProductAlertSignup.tsx`  
**Endpoint:** `POST /api/alerts`

1. User enters email on a product page or compare result.
2. Submits with optional price threshold.
3. Backend stores in `product_alerts` collection.
4. Daily cron (06:00 UTC) checks `findFiringAlerts` and sends emails when condition is met.
5. Email includes unsubscribe link with signed token.

### Gap
Alert email formatting and delivery depend on `ALERT_EMAIL_ENABLED=true` and `SMTP_*` env vars. If not configured, alerts are silently not sent.

---

## Flow 6: URL Submission (IngestByUrl)

**Component:** `src/components/IngestByUrl.tsx`  
**Endpoint:** `POST /api/products/ingest`

1. User pastes an Amazon URL or ASIN into the ingest form.
2. Backend extracts ASIN, creates a placeholder product if not already in catalog.
3. Enqueues hydration jobs for all 4 marketplaces.
4. Returns placeholder product.
5. Frontend navigates to `/product/:asin`.
6. Product page shows pending marketplace rows when the ASIN is in catalog, or a product-specific missing state while tracking is being added.
7. Worker hydrates in the background.

---

## Flow 7: Admin Catalog Management

**Route:** `/admin-prezzreali`  
**Requires:** Admin login at `/admin-login`

1. Admin logs in (Bearer token stored in session).
2. Can view, create, update, delete products in catalog.
3. Can set `featured: true` to promote a product to homepage.
4. Can set affiliate configs per marketplace.

---

## Loading States

| State | Trigger | Component | User Message |
|---|---|---|---|
| Initial search load | Query submitted, API in flight | `CompareLoadingState` | Skeleton loader |
| Hydration pending | `needsHydration: true` on a price row | Row-level spinner | "Verifying Malta price…" |
| Load more | Expand API in flight | Button spinner | Loading indicator |
| Recheck in flight | Rehydrate API called | Row spinner | "Checking…" |
| Hydration timeout | Budget exceeded, rows still pending | Timeout state | "Couldn't verify in time — try again" |
| Degraded mode | Stale cache served after scrape failure | `DegradedBanner` | "Amazon may be slow" |

---

## Empty States

| State | Trigger | Component |
|---|---|---|
| No results | Search returns `mode: "amazon-search"` | `NoResultsBlock` + `AmazonSearchFallback` |
| No results for ASIN | ASIN not found in catalog or scrape | `NoResultsForAsinBlock` |
| No exact match (partial) | Results found but relevance < threshold | `NoExactMatchAlert` |
| No featured deals | Homepage `?deals=true` returns empty | FeaturedDeals empty state |

---

## Error States

| Error | Where shown | Recovery |
|---|---|---|
| API network error | AppErrorBoundary | Retry / refresh |
| Search rate limit (429) | Alert in search UI | Wait and retry |
| Product page 404 | Product.tsx | Link back to search |
| Admin auth failure | AdminLogin.tsx | Re-enter credentials |
| Ingest ASIN invalid | IngestByUrl.tsx | Error message |
| Alert signup failed | ProductAlertSignup.tsx | Error message |

---

## Mobile-Specific Behaviors

- `SearchFilters` collapses to a drawer on mobile (controlled by `showMobileFilters` state).
- `useIsMobile` hook (breakpoint: 768px) drives conditional rendering.
- ProductCard on mobile: stack layout, larger touch targets.
- No horizontal scrolling allowed in results.
- All price information must be visible without horizontal scroll.

---

## Motion Design System

Motion in PrezzReali must clarify state. It must never imply verification, availability, or price certainty that the data does not support.

### Motion tokens (`src/index.css`)

| Token | Value | Use case |
|---|---|---|
| `--motion-fast` | 120ms | Button press, icon swap |
| `--motion-base` | 200ms | Input focus, filter toggle, badge transition |
| `--motion-slow` | 280ms | Card entrance, empty-state reveal |
| `--motion-stagger` | 35ms | Per-card stagger delay (max 200ms total) |
| `--motion-ease-out` | `cubic-bezier(0.16, 1, 0.3, 1)` | Elements entering |
| `--motion-ease-in-out` | `cubic-bezier(0.4, 0, 0.2, 1)` | State transitions |

### Keyframes (`tailwind.config.ts`)

| Name | Duration | Use |
|---|---|---|
| `fade-in` | 250ms | Hero section, page-level element entrance |
| `card-enter` | 220ms | Product card entrance (with stagger delay) |
| `scale-in` | 180ms | Dropdowns, popovers |
| `empty-state-enter` | 220ms | No-results, no-exact-match blocks |
| `row-confirmed` | 1200ms | Single-fire flash when marketplace confirms price |

### Allowed animations

- Search feedback (input border + shadow transition on focus)
- Result-card reveal with stagger (max 200ms total delay)
- Filter application (button press state)
- Verification progress bar `scaleX` (active only; stops at terminal state)
- Favorite/save confirmation (if implemented)
- Price update highlight (soft background pulse, 600–900ms, then returns to normal)
- Empty-state recovery prompt entrance

### Forbidden animations

- Progress bar animation after polling has stopped
- `animate-pulse` on skeleton cells after `verificationTimedOut` is true
- Fake progress bar fixed at a static width (implies false certainty)
- Any animation that uses `width`, `height`, `top`, `left` (layout-heavy — forces reflow)
- `box-shadow` animations (layout-heavy)
- Casino-style flashing, exaggerated bounces, confetti
- Decorative animation that competes with price readability
- Any animation that delays the user from reading results

### Reduced motion

`@media (prefers-reduced-motion: reduce)` in `src/index.css` collapses all transitions to 0.01ms. State changes still happen instantly — users still receive functional feedback.

### Progress bar rule

All progress bars must use `transform: scaleX(n)` with `transform-origin: left`, not `width: n%`. This keeps the animation compositor-friendly (no layout recalc). See `HydrationProgress.tsx` and `VerificationMeter.tsx`.

### Verification animation states

| State | Animation |
|---|---|
| Hydrating (polling active) | `scaleX` fills smoothly; `Loader2 animate-spin` icon |
| Timed out | Bar stays at last position; `Check` icon replaces spinner |
| All confirmed | Bar at 100%; `Check` icon; `bg-success` color |

The animation must reach a clear terminal state. It must never loop indefinitely on a timed-out or complete verification.
