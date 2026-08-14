# Invariants

Rules that must never be broken. Each invariant has a test that proves it. Violating any of these is a P0 defect.

---

## I1: A stale price must never look fresh

**Why it exists:** Displaying an old price as current misleads buyers. A product that was €299 three days ago may now be €350.

**Where enforced:**
- `backend/src/routes/search.js:319` — `freshnessScore` computed at response time from `lastChecked`
- `src/components/compare/CacheFreshnessChip.tsx` — renders `stale`/`expired` badge

**Tests that protect it:**
- `src/components/compare/CacheFreshnessChip.test.tsx` — verifies stale/expired badges render
- `src/hooks/useHydrationTimeout.test.ts` — verifies timeout marks stale pending rows

**Bug if violated:** User sees an expired price presented as current. Clicks affiliate link. Finds different price on Amazon. Trust destroyed.

---

## I2: A missing unit size must never produce a fake unit price

**Why it exists:** Unit price (€/kg, €/L) is meaningless without a confirmed package size. Dividing a price by an assumed size is fabrication.

**Where enforced:**
- `src/lib/products/helpers.ts` — `hasMaltaDelivery` and price helper functions
- Frontend components must not attempt unit price calculation when `packageSize` is null/undefined

**Tests that protect it:**
- `src/lib/products/helpers.test.ts`

**Bug if violated:** User comparison shows unit price column where one entry is fabricated. Cheapest-per-unit ranking is wrong.

---

## I3: Cheapest listed price ≠ cheapest verified price

**Why it exists:** A listed price (basePrice from search card) does not include Malta shipping. The cheapest listed price may be the most expensive after Malta delivery is added.

**Where enforced:**
- `backend/src/routes/search.js:744` — `productTier` puts confirmed-shipping products in tier 0, pending in tier 1
- `backend/src/routes/search.js:600` — `rankProducts` ranks by tier first, then by `totalPrice` (confirmed only)
- TRUTH_REGISTRY I9 enforcement prevents computing `totalPrice` from unconfirmed shipping

**Tests that protect it:**
- `backend/src/routes/search.test.js` — tier ranking tests
- `src/pages/Compare.invariants.test.tsx`

**Bug if violated:** User clicks "cheapest" which has no Malta shipping confirmation. Actual delivered price may be significantly higher. Complaint: "PrezzReali lied about the price."

---

## I4: totalPrice must never be shown for estimated shipping (TRUTH_REGISTRY I9)

**Why it exists:** Estimated shipping is a model, not a measurement. Showing it as a confirmed total is a false representation. For Malta, cross-border shipping costs are highly variable and frequently hidden until checkout.

**Where enforced:**
- `backend/src/routes/search.js:306–311` — `normalizeMarketplacePrice`: totalPrice only set when `shippingPriceSource === 'confirmed' || 'cart-simulated'`
- `backend/src/engines/product-resolver.js:26–31` — output spec mandates this rule

**Tests that protect it:**
- `backend/src/engines/product-resolver.invariants.test.js` — tests that estimated shipping does not produce totalPrice
- `src/pages/Compare.invariants.test.tsx`

**Bug if violated:** Backend returns a `totalPrice` computed from estimated shipping. This looks identical to a confirmed total. User is presented a "best deal" that may cost €30 more at checkout.

---

## I5: hard_unavailable products must have null prices

**Why it exists:** An unavailable product has no meaningful price. Showing a price for an unavailable product implies it can be bought.

**Where enforced:**
- `backend/src/engines/product-resolver.js` — output spec
- `backend/src/services/productHydrator.js` — sets all prices null on hard_unavailable detection

**Tests that protect it:**
- `backend/src/engines/product-resolver.invariants.test.js`

**Bug if violated:** User sees a price for an unavailable product. Clicks affiliate link. Lands on "Currently unavailable" page.

---

## I6: Honeypot products must not appear in public listings

**Why it exists:** Honeypot ASINs are tripwires to detect scrapers. Exposing them publicly would make them useless as canaries and could confuse real users.

**Where enforced:**
- `backend/src/routes/products.js:189` — `filter._honeypot = { $ne: true }` on all public listings

**Tests that protect it:**
- `backend/src/routes/products.test.js`

**Bug if violated:** A fake/canary product appears in user search results. User clicks and finds a non-product page.

---

## I7: Affiliate URLs must only be generated for purchasable rows

**Why it exists:** Generating an affiliate link for `no_malta_shipping` or `hard_unavailable` rows could earn commission on a click that leads to a product the user cannot actually buy and receive.

**Where enforced:**
- `backend/src/routes/search.js:337` — `affiliateUrl` is only included in `normalizeMarketplacePrice` output when the row is purchasable
- `src/types/product.ts:101` — documented in type comments

**Tests that protect it:**
- `src/components/ProductCard.test.tsx` — verifies no affiliate link on unavailable rows

**Bug if violated:** User clicks "Buy" on an unavailable row. Commissions earned on dead links. User confused.

---

## I8: Search query validation must run before any scrape or DB query

**Why it exists:** Malformed queries (HTML injection, emoji-only, very long strings) can burn scrape budget and produce useless results.

**Where enforced:**
- `backend/src/routes/search.js:150–174` — `validateQuery` runs first in all three route handlers

**Tests that protect it:**
- `backend/src/routes/search.test.js` — validates rejects invalid queries

**Bug if violated:** HTML injection via `?q=<script>` triggers a live Amazon scrape. Scrape budget wasted. Potential log injection.

---

## I9: Mock data in TruthFirstEngine must never appear in production response paths

**Why it exists:** `TruthFirstEngine._getMockDiscoveryCandidates` contains hardcoded fake ASINs. These are only valid in test environments. If called in production, fake products appear in results.

**Where it exists:** `backend/src/engines/truth-first-engine.js:562` — `_getMockDiscoveryCandidates` method

**Where enforced:** The method is only called when `_discoverMarketplaceCandidates` returns empty AND there is no production guard. **CURRENT RISK: This method has no environment guard.**

**Tests that protect it:**
- `src/lib/discoveryEngine.invariants.test.ts` (frontend)

**Bug if violated:** Hardcoded Apple iPhone, MacBook, AirPods ASINs appear in real user results. These ASINs may be wrong or expired. Trust destroyed.

**Remediation needed:** Add `if (process.env.NODE_ENV === 'production') return [];` before the mock return in `_getMockDiscoveryCandidates`.

---

## I10: Mobile users must complete the core comparison flow

**Why it exists:** PrezzReali is primarily used on mobile. If the comparison flow is broken on mobile, the product fails its primary use case.

**Where enforced:**
- `e2e/mobile-iphone.spec.ts` — Playwright tests at iPhone viewport
- `src/hooks/use-mobile.tsx` — 768px breakpoint drives conditional rendering
- Tailwind responsive classes on all layout components

**Tests that protect it:**
- `e2e/mobile-iphone.spec.ts`
- `e2e/visual-regression.spec.ts` — 320px and 768px snapshots

**Bug if violated:** Mobile user cannot see prices, filters, or affiliate links. Core product experience fails on the primary device.

---

## I11: "Shipping not stated" must mean the extractor genuinely cannot find stated shipping evidence

**Why it exists:** "Shipping not stated" is a UI truth claim. Using it as a catch-all for extraction failures (locale pattern miss, DOM selector miss, parser error) misleads the user into thinking Amazon did not disclose shipping when the system failed to read it.

**Where enforced:**
- `backend/src/services/productHydrator.js:extractMaltaShippingWithSource` — returns `{ price: null, source: null }` only when no shipping evidence is found
- `backend/src/services/productHydrator.js:hydrate()` — `shippingOutcome === 'regex_miss'` with non-empty `shippingText` logs `shippingFailureReason: 'LOCALE_PATTERN_MISS'`
- Amazon IT keywords (`Spedizione`, `Consegna`, `Entrega`) and ES keywords (`Envío`, `Entrega`, `Gastos de envío`) are in all three extraction patterns and the free-shipping regex
- The `isCrossBorderMalta` guard whitelist includes `consegna` and `entrega` so Pattern A matches on those keywords are not suppressed

**Tests that protect it:**
- `backend/src/services/productHydrator.test.js` — "Amazon IT locale shipping extraction", "Amazon ES locale shipping extraction", "DE/FR regressions still pass after IT/ES fix" describe blocks

**Bug if violated:** Amazon IT shows "Spedizione: 9,99 €". User sees "Shipping not stated." The page stated shipping. The system failed to read it.

---

## INV-SHIPPING-002: Locale parser misses are not "shipping not stated"

**Why it exists:** Each Amazon locale uses different delivery vocabulary. A parser that only knows English and German keywords will silently mis-classify Italian or Spanish shipping evidence as absent. The extraction layer must cover all active locales before returning null.

**Supported keywords per locale (must be present in all three patterns + free-shipping regex):**
- **DE:** `Lieferung`, `Versand`, `Versandkosten`, `kostenlose Lieferung`, `portofrei`
- **FR:** `livraison`, `frais de port`, `livraison gratuite`
- **IT:** `Spedizione`, `Consegna` — both must be in Pattern A, B, C, and the free-shipping regex; `consegna` must be in the `isCrossBorderMalta` guard whitelist
- **ES:** `Envío`, `Entrega`, `Gastos de envío` — `entrega(?:\s+[a-zA-ZÀ-ž]+)*` in Pattern B to allow destination phrases like "Entrega a Malta: 10,50 €"

**Where enforced:**
- `backend/src/services/productHydrator.js` — Pattern A (`leading`), Pattern B (`labelled`), Pattern C (`deliveryMatches`), `freeMatch` regex, `isCrossBorderMalta` guard
- When extraction fails on text that contains delivery evidence, `shippingFailureReason: 'LOCALE_PATTERN_MISS'` is logged (not silently null)

**Tests that protect it:**
- `backend/src/services/productHydrator.test.js` — "Amazon IT locale shipping extraction" (7 tests), "Amazon ES locale shipping extraction" (8 tests), "DE/FR regressions still pass after IT/ES fix" (5 tests)

**Bug if violated:** "Consegna: 9,99 €" on Amazon IT page. Parser does not recognise `consegna` (or `isCrossBorderMalta` guard suppresses it). `shippingOutcome = 'regex_miss'`. User sees "Shipping not stated." The page stated shipping.

---

## Search and Catalog Truth Invariants

### INV-CATALOG-001: Zero results are not market truth

A zero-result search is only allowed to mean "not found in the covered catalog."

It must not mean:
- no Maltese retailer sells this product
- this is the cheapest possible result
- the market was fully checked
- the product does not exist

unless coverage is explicitly verified.

**Where enforced:** UI must never present `0 matches` as a market conclusion without a coverage disclaimer.

**Bug if violated:** User searches `samsung tv`, sees zero results, concludes Samsung TVs are unavailable via Amazon to Malta. They are not — electronics coverage is simply partial.

---

### INV-CATALOG-002: Coverage must be visible

If a category is not covered, partially covered, stale, mock-only, or seed-only, the UI must say so.

**Where enforced:** Zero-result states must carry a coverage disclaimer, not a bare empty state.

**Bug if violated:** User sees a clean empty state on an uncovered category and concludes the product does not ship to Malta.

---

### INV-CATALOG-003: Seed data must never look verified

Development seed products can support UX testing, but they must never be displayed as verified live market prices.

**Where enforced:** Seed/mock products must carry a distinct trust state. They must not receive a `confirmed` or `cart-simulated` shippingPriceSource.

**Bug if violated:** A seed product appears in results with a confirmed total price. User clicks affiliate link, finds a completely different price at checkout.

---

### INV-CATALOG-004: Search must normalize common language

The search layer must normalize common user terms to their canonical product forms, including:
- `tv`, `television`, `smart tv`, `4k tv`
- `washing liquid`, `detergent`
- `coke`, `coca cola`
- `toilet paper`, `toilet roll`

**Where enforced:** `backend/src/routes/search.js` — query normalization before catalog lookup.

**Bug if violated:** User searches `tv`, finds zero results. Catalog contains Samsung TVs indexed as `television`. Normalization gap silently hides the catalog.

---

### INV-CATALOG-005: Query intent matters

If a user searches for an uncovered category, the app must explain the coverage gap and offer recovery actions.

**Where enforced:** Zero-result response must include coverage metadata. UI must render an actionable message, not a bare empty state.

**Bug if violated:** User searching for a legitimate category gets a generic "no results" message with no explanation and no path forward. Converts a catalog gap into a perceived product failure.

---

## Search Determinism and Normalization Invariants

### INV-SEARCH-001: Repeat search determinism

The same query against the same catalog state must return the same result set.

Stateful regular expressions, mutable global matchers, or cached query state must not cause repeated searches to fail.

**Tests that protect it:**
- Repeated `samsung tv` search must return the same catalog match.

**Bug if violated:** User searches `samsung tv` twice and gets different results. Perceived as non-deterministic or broken.

---

### INV-SEARCH-002: Synonym coverage for common retail terms

Common product terms must normalize across user language variants. Examples that must map to the canonical television intent:
- `tv`, `television`, `smart tv`, `4k tv`
- `fernseher` (German), `televisore` (Italian), `téléviseur` (French)

**Where enforced:** Query normalization layer in `backend/src/routes/search.js` before catalog lookup.

**Bug if violated:** User searches `fernseher`, finds zero results. Catalog contains Samsung TVs. Normalization gap silently hides the catalog.

---

### INV-SEARCH-003: Fallback must respect product type

Fallback search must not return wrong-type products.

`samsung tv` must not fall back to Samsung phones. Fallback is only valid when the fallback product type matches the inferred query intent.

**Where enforced:** Fallback logic must check product type alignment before surfacing fallback results.

**Bug if violated:** User searches `samsung tv`, gets a page of Samsung Galaxy phones. Trust destroyed. User concludes TVs are not available.

---

### INV-SEARCH-004: Filtered candidates are not the same as no candidates

If candidates existed before filters but were removed by Malta delivery logic or other filters, the system must preserve the exclusion reason.

Large TVs excluded by Malta delivery restrictions must produce an explicit exclusion reason — not a silent zero-result.

**Where enforced:** Filter pipeline must annotate exclusion reasons in debug metadata. Zero-result responses must include whether candidates were found-but-filtered vs. not-found.

**Bug if violated:** Valid products exist but are filtered. UI shows "0 results" with no explanation. User concludes the product is unavailable via Amazon to Malta.

---

---

## I11: Motion must clarify state — never imply certainty that data does not support

**Why it exists:** Animation that continues after a terminal verification state, or that uses progress aesthetics on loading skeletons, creates a false sense of activity. Users infer that "something is checking" when nothing is. This is a trust violation equivalent to showing a stale price as current.

**Rules enforced:**
- Progress bars must only animate while a request is actively in flight.
- `animate-pulse` skeleton cells must not appear after `verificationTimedOut` is true.
- `HydrationProgress` and `VerificationMeter` must resolve to a static terminal state (settled bar, `Check` icon) when polling stops — not continue looping.
- `prefers-reduced-motion: reduce` must collapse all transitions to instant state changes.
- Progress bar fill must use `scaleX` (compositor-friendly), never `width` (layout-heavy).
- Motion tokens (`--motion-fast`, `--motion-base`, `--motion-slow`) must be used — no scattered hard-coded durations.

**Where enforced:**
- `src/index.css` — `@media (prefers-reduced-motion: reduce)` block
- `src/components/HydrationProgress.tsx` — `scaleX` progress bar, terminal Check state
- `src/components/compare/VerificationMeter.tsx` — stops animation on `hydrationTimedOut`
- `src/components/ProductCard.tsx` — pending skeleton rows removed when `verificationTimedOut`
- `tailwind.config.ts` — keyframe durations anchored to motion tokens

**Tests that protect it:**
- `src/components/compare/HydrationProgressStrip.test.tsx`
- Verify `animate-pulse` is absent on timedOut rows in `ProductCard`

**Bug if violated:** Spinning loader or pulsing skeleton visible after verification has stopped. User waits indefinitely for results that have already finished loading. Trust destroyed: "It's been loading for 2 minutes."

---

## I12: Search CTA must not claim "cheapest" unless coverage, availability, delivery, and freshness are all verified

**Why it exists:** The primary search button is the highest-visibility copy in the product. Claiming "Find Cheapest Price" when shipping to Malta is unconfirmed, market coverage is partial, or freshness is stale is a false advertising violation and a trust signal failure.

**Rules enforced:**
- The primary search CTA must use only neutral comparative copy: "Compare prices", "Check prices", "Search prices", or "Find price".
- No A/B variant may serve superlative copy ("cheapest", "best", "lowest") on the search button.
- The `search.button.cheapest` translation key is permanently retired. Do not re-add it to any locale file.
- The experiment `search_cta_copy` may continue running for analytics, but all live variants must map to `t('search.button')`.

**Where enforced:**
- `src/components/SearchBar.tsx` — `buttonLabel` always uses `t('search.button')` regardless of experiment variant
- `src/lib/i18n/locales/*.ts` — `search.button.cheapest` key removed from all 6 locale files

**Tests that protect it:**
- `src/components/SearchBar.test.tsx` — asserts button renders "Compare prices" text

**Bug if violated:** 50% of users see "Find Cheapest Price" on the primary CTA when cheapest cannot be proven. Trust signal contradicts the product's core promise.

---

### INV-UX-SEARCH-001: Search submit is single-flight — no duplicate requests, no stale overwrites

While a search request is in flight:
- The search button must be disabled and show a loading indicator.
- Pressing Enter must not submit a duplicate request.
- If a second search is submitted before the first resolves, the first response must be discarded (generation counter pattern).

**Where enforced:**
- `src/components/SearchBar.tsx` — `isSubmitting` prop disables button and Enter key guard; `Loader2` spinner shown; `aria-busy` set
- `src/pages/Compare.tsx` — `searchGenRef` incremented on each `handleSearch`; ASIN async IIFE checks `searchGenRef.current !== myGen` before `setResults`; `isSubmitting={isLoading || liveSearch.isLoading}` passed to all three `SearchBar` instances

**Tests that protect it:**
- `src/components/SearchBar.test.tsx` — `isSubmitting prop` describe block: button disabled, Enter blocked, label changes

**Bug if violated:** User submits A, types B quickly, submits B. A resolves last and overwrites B results. User sees stale results for a query they cancelled. Double-submit burns scrape budget.

---

### INV-SEARCH-005: Zero confirmed results require honest copy

The UI must not say "showing what we have" when confirmed results are zero.

It must state whether the issue is:
- partial coverage
- not covered
- stale data
- filter exclusion
- source failure
- true no-result in a verified catalog

**Where enforced:** Zero-result and partial-result UI states must be distinct. Copy must match the actual cause.

**Bug if violated:** User sees "showing what we have" with zero items and no explanation. Equivalent to lying about coverage state.

---

### I-COPY-02: Homepage stats must describe their data source truth level

A stat displayed on the homepage must carry a label that accurately reflects whether its source is live, cached, partial, stale, seed-derived, estimated, or unknown.

**Rules enforced:**
- `/api/stats` must return a `statsTruth` block with `asinCountSource`, `offerCountSource`, `deliveryCountMeaning`, `lastRefreshStatus`, and `lastRefreshAgeSeconds`.
- `HeroStats` must derive its display labels at render time from `statsTruth`. It must not hardcode optimistic copy.
- Forbidden: labeling a stat as "live", "confirmed", or "Malta-deliverable" when the underlying source is `mixed`, `estimated`, `partial`, or `unknown`.
- Required: when `lastRefreshStatus === 'stale'`, the refresh label must read "Stats may be stale". When `unknown` or absent, "Refresh status unknown".
- Stale threshold: `lastRefreshAgeSeconds > 600` (10 minutes).

**Where enforced:**
- `backend/src/routes/stats.js` — computes `statsTruth` from collection state
- `src/components/HeroStats.tsx` — renders labels driven by `statsTruth`
- `src/lib/api/stats.ts` — typed contract for `StatsTruth`

**Tests that protect it:**
- `src/components/HeroStats.test.tsx` — fresh/stale/unknown refresh states; mixed/unknown delivery; partial catalog labelling
- `src/lib/i18n/locales.test.ts` — locale copy must not reintroduce overclaims

**Bug if violated:** Homepage shows "Last successful refresh: 2 hours ago" while the stats are actually stale, or labels offers as "Confirmed Malta-deliverable" when only mixed-source shipping data is available. User assumes the catalog is live when it is partial.

---

## INV-DEPLOY-001: Staging deployment must be confirmed before claiming success

**Why it exists:** A Vercel build marked "Ready" does not prove the app is functionally correct at the deployed URL. Claiming deployment success without runtime verification creates false confidence that a broken or unchanged deploy is live.

**Rules enforced:**
- Do not claim a deployment is "done" until the target URL returns an HTTP 200 and a functional response.
- For `develop` → staging: the preview URL returned by `vercel ls` must be reachable and load a SearchBar.
- For `main` → production: `https://prezzreali.mt` must respond and the golden path (search → results) must complete.
- A Vercel build status of `● Ready` is a necessary but not sufficient condition for deployment success.
- Password-protected preview URLs (401) must be documented as unverified — not reported as successful.
- `staging.prezzreali.mt` is the canonical staging URL. If it returns 404, the domain mapping is broken and must be investigated before claiming staging is up.

**Where enforced:**
- This file
- `CLAUDE.md` — Dev Deployment Verification Rule
- Post-push verification step in any autonomous deploy task

**Tests that protect it:**
- Manual: `curl -s -o /dev/null -w "%{http_code}" <preview-url>` must return `200`
- E2E smoke: `pnpm exec playwright test e2e/smoke.spec.ts` against the staging URL

**Bug if violated:** Developer reports "deployed to staging" but the URL returns 401/404. A subsequent reviewer or user finds the feature is not live. Deploy feedback loop is broken.

---

## INV-PORT-001 — Canonical ports are runtime contracts

PrezzReali local runtime verification must use canonical ports unless the user explicitly approves otherwise.

**Canonical local ports:**
- Frontend dev server: `3001`
- Backend API: `5001`

Verification from any other local port is invalid unless the deviation is explicitly documented and approved.

**Where enforced:**
- `vite.config.ts` — `port: 3001, strictPort: true`
- `backend/src/server.js` — throws if `PORT !== 5001` in non-production

---

## INV-PORT-002 — No silent port fallback

The app must not silently auto-increment, fallback, or substitute ports during verification.

If `3001` or `5001` is occupied, the occupying process must be identified. The agent must not use `3000`, `5000`, `5173`, `8080`, or any other fallback port as proof without explicit approval.

**Where enforced:**
- `vite.config.ts` — `strictPort: true` causes Vite to fail rather than auto-increment
- `src/lib/api/client.ts` — throws in dev if `VITE_API_URL` is set to a non-5001 port

---

## INV-PORT-003 — Stale process invalidates runtime proof

A process started before the commit being tested is stale.

A stale frontend or backend process cannot be used as runtime proof.

The agent must confirm process start time is after the commit being verified before claiming any runtime result.

---

## INV-PORT-004 — Frontend/backend pairing must be explicit

Runtime verification must state which frontend URL is connected to which backend API URL.

A frontend served from `3001` but connected to an unexpected backend does not prove the intended system.

The canonical local pairing is:
```
Frontend:   http://localhost:3001
Backend:    http://localhost:5001
Proxy:      Vite proxies /api → http://localhost:5001
```

---

## INV-PORT-005 — SSH tunnels are not local backend proof

If port `5001` is an SSH tunnel, proxy, or port-forward, it must be identified as such.

A tunnel on `5001` is not equivalent to a freshly started local backend process.

The agent must run `lsof -i :5001` and check whether the process is `node` (backend) or `ssh` (tunnel) before claiming backend proof.

---

## INV-CARD-001 — Cards are price-first

Product imagery must support recognition, not dominate the offer.

A homepage card that shows a large image while hiding or pushing down price/trust information violates PrezzReali's price-utility purpose.

**Homepage offer cards** must use `CompactOfferCard` (not `ProductCard`):
- Image container: `h-[104px]` fixed height, `object-contain`
- Grid: `grid-cols-2 md:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5`
- Price must be visible without scrolling
- Trust/delivery status must be visible without scrolling

**Compare page cards** may use full `ProductCard` where side-by-side marketplace comparison is the goal.

**Where enforced:**
- `src/components/FeaturedDeals.tsx` — uses `CompactOfferCard`
- `src/components/CompactOfferCard.tsx` — image container has `compact-offer-image h-[104px]` class
- `src/components/CompactOfferCard.test.tsx` — verifies image height, price, and trust render

---

## INV-CARD-002 — Homepage cards must be scan-dense

Homepage offer cards must not behave like ecommerce poster cards.

A valid homepage offer card must keep product imagery secondary to:
1. delivered price
2. marketplace
3. delivery/trust status
4. action

Desktop homepage grids must support at least four visible offer cards when viewport width and product count allow.

**Where enforced:**
- `src/components/FeaturedDeals.tsx` — grid supports `lg:grid-cols-4` and `2xl:grid-cols-5`
- `src/components/CompactOfferCard.tsx` — normalized image box is `h-[104px]`, with contained imagery capped below the full slot
- `src/components/FeaturedDeals.test.tsx` — verifies compact cards, dense grid classes, and no empty category tabs

---

## INV-PRODUCT-002 — Product CTA must lead to a decision page

The homepage compact card CTA must route to product identity UX, not a generic search result list.

The canonical route is `/product/:asin`. Legacy slug-ASIN URLs may be accepted, but product-card CTAs and valid ASIN searches must use the ASIN identity route.

The destination must answer:
- What product is this?
- Which Amazon marketplace has the best delivered total?
- Which offers are confirmed, estimated, failed, or unavailable?
- How fresh is the data?
- What can the user click next?

It must never render a generic "0 matches" search state as the outcome of clicking a product.

## INV-WORKER-001 — Workers require explicit lifecycle control

Scraper, refresh, catalog, and alert workers must not start accidentally.

Dev/local workers must be off unless explicitly enabled.
Production workers must be controlled by explicit environment flags.

## INV-WORKER-003 — Backend availability is independent from workers
The backend API must be able to start and answer `/health` with database unavailable and all workers disabled.
Worker startup, worker failure, MongoDB timeout, catalog bootstrap, delivery hydration, or cron setup must not prevent the backend from binding to its canonical port.
The API must expose its infrastructure state truthfully through `/health`.

## INV-SNAPSHOT-001 — Failed attempts cannot erase confirmed truth
For each ASIN + marketplace, the latest hydration attempt and the last confirmed delivered-price snapshot must be stored separately.
A failed, incomplete, blocked, unavailable, or parser-failed attempt must never replace a previous confirmed delivered total.
Confirmed snapshots may only be replaced by newer confirmed snapshots.

**Enforcement:**
- `backend/src/services/offerSnapshotStore.js` is the single point of truth for snapshot writes
- `isConfirmable()` rejects PARSER_FAILED, CAPTCHA_OR_BLOCKED, DELIVERY_NOT_CONFIRMED, SHIPPING_NOT_STATED, DELIVERY_NOT_AVAILABLE_TO_MALTA, UNKNOWN, STALE
- Caller-provided `isLastConfirmed=true` is ignored on non-confirmable confidences
- Tests: `backend/src/services/offerSnapshotStore.test.js`

## INV-OFFER-001 — Price clarity requires structured offer state

A marketplace offer must not be displayed as a simple price unless delivery, total, confidence, and freshness are also represented or explicitly unavailable.

## INV-FONT-001 — No unapproved remote font dependency

The runtime CSS must not import remote fonts unless explicitly approved.

The default PrezzReali typography system is system UI:

```
ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif, "Apple Color Emoji", "Segoe UI Emoji"
```

A remote font import is a release-relevant dependency because it affects performance, privacy, CSP surface, FOUT/FOIT, and offline resilience.

**Enforcement:**
- `src/index.css` must contain no `@import url('https://fonts.googleapis.com/...')`
- `index.html` must contain no `<link>` to `fonts.googleapis.com` or `fonts.gstatic.com`
- Approved exceptions must be documented in `docs/BRAND_KIT.md` with license, performance, and privacy impact

## INV-SEED-001..010 — Local dev catalog seeding

Local-dev seed scripts exist so the Docker stack can render product cards
and product pages without hitting production Atlas, scraping Amazon, or
enabling workers. Implementation in [LOCAL_DEV_SEEDING.md](LOCAL_DEV_SEEDING.md).
Tests in `backend/src/scripts/seed-local-dev.test.js`.

- **INV-SEED-001** — Local seed scripts must refuse non-local database targets. Atlas / `mongodb+srv://` / remote hostnames are rejected; only `localhost`, `127.0.0.1`, `::1`, and the docker service name `mongo` are accepted. DB names matching `production`, `*-prod`, `prezzreali-prod`, or `*atlas*` are rejected.
- **INV-SEED-002** — Seed documents must be explicitly marked as dev seed data (`source: 'DEV_SEED'`, `seeded: true`, `seedVersion: 'local-dev-v1'`, `seededAt`). The marker must be queryable.
- **INV-SEED-003** — Local seed data must be deterministic and idempotent. Seed scripts upsert by ASIN; re-running does not duplicate.
- **INV-SEED-004** — Clear seed command must delete only seed-marked documents. A wide `deleteMany({})` is forbidden.
- **INV-SEED-005** — Dev seed prices must not be represented as real Amazon-confirmed truth. No row may use `shippingPriceSource: 'confirmed'` or `'cart-simulated'`. `totalPrice` is always `null`.
- **INV-SEED-006** — Local seed must cover all four Amazon EU marketplace rows (DE/IT/FR/ES) with a mix of `available`, pending (`needsHydration:true`), and unavailable (`no_malta_shipping`).
- **INV-SEED-007** — Local seed scripts must never call Amazon, PA API, hydrator, or scraper services. The seed module imports nothing from `services/amazonSearch.js`, `services/productHydrator.js`, `workers/*`, or `services/dealDiscovery.js`.
- **INV-SEED-008** — Seeding must not alter worker posture. After `npm run seed:local-dev`, `/api/health` must still report all five worker flags `false` and `backgroundDispatchEnabled: false`.
- **INV-SEED-009** — Local seeded stack must prove product cards and product pages render. `/api/products?limit=3`, `/api/products/<SEEDED_ASIN>`, `/api/search?q=iphone` must return seed data; `/product/<SEEDED_ASIN>` must render the full product page (not just SPA shell).
- **INV-SEED-010** — Seed implementation must stay inside `backend/src/scripts/seed-local-dev-*.js`, the matching test, the `seed:local-dev` / `seed:local-dev:clear` package scripts, and `docs/LOCAL_DEV_SEEDING.md`. Routes, services, hydrator, scraper, frontend UI, and Railway/Vercel config are off-limits.

---

## INV-RUNTIME-HEADER-001 — HTTP headers require runtime proof

A header added to a backend route is not runtime-verified by source tests alone. Source-presence regex, unit tests, mocked-response tests, TypeScript, and a green build only prove the header is implemented in the code. They do not prove that a running backend serving the commit under test emits the header.

### Rule

If a change introduces or modifies an HTTP header, proof must be separated into:

1. **Source proof**
   - code contains the header
   - tests protect the branch (unit / source-presence / mocked-response)
   - build / typecheck pass

2. **Runtime proof**
   - a live backend serving the commit returns the header over HTTP
   - evidence is a `curl -i` response or equivalent network capture
   - the backend process or container started after the commit being tested (Stale Runtime Rule applies)

### Required status labels

Reports must use only one of these:

- `SOURCE-SEALED / RUNTIME-PENDING`
- `RUNTIME-VERIFIED`
- `PRODUCTION-VERIFIED`

### Invalid claims (without a captured live HTTP response)

- "header verified"
- "endpoint verified"
- "runtime verified"
- "production verified"

### Local runtime requirements

For local proof, the report must provide:

```text
backend URL
canonical port
PID / container name
start time after commit
exact curl command
response header excerpt
```

### Production runtime requirements

For production proof, the report must provide:

```text
production URL
deploy / commit identity if available
uptime or deployment time
exact curl command
response header excerpt
```

### Protected examples — dispatch gating (PR-A, commit `305b59c`)

```bash
curl -si 'http://localhost:5001/api/search?q=somethinguncached' | grep -Ei 'X-Scraper-Disabled|X-Hydration-Disabled|HTTP/'
curl -si 'http://localhost:5001/api/search/expand?q=iphone&cursor=test' | grep -Ei 'X-Scraper-Disabled|X-Hydration-Disabled|HTTP/'
curl -si 'http://localhost:5001/api/quotes?asin=B0DEVIPH15'              | grep -Ei 'X-Hydration-Disabled|HTTP/'
curl -s  'http://localhost:5001/api/health'                              | grep -oE '"workerMode":\{[^}]*\}'
```

Expected with `SCRAPER_ENABLED=false` and `REFRESH_WORKER_ENABLED=false` on a backend started after `305b59c`:

```text
X-Scraper-Disabled: 1     (on the search routes)
X-Hydration-Disabled: 1   (on the search routes when scrape produced rows, and on /api/quotes)
workerMode.scraperEnabled: false
workerMode.refreshWorkerEnabled: false
```

### Bug if violated

An agent claims that dispatch gates are "verified" because regex / source-presence tests passed, while no running backend was checked. The header may be missing at runtime due to:

- stale container or process started before the commit
- wrong deployment serving an older bundle
- middleware stripping or overwriting the header
- a route branch that bypasses the gate at request time
- response already streamed before `setHeader` is called

The Runtime Header Proof Rule in `CLAUDE.md` enforces this invariant in agent reports.


## INV-LEGAL-001 — Legal pages must be globally reachable

`/privacy`, `/terms`, and `/affiliate-disclosure` must:

1. Exist as committed `*.tsx` files in `src/pages/`
2. Have a wired `<Route>` in `src/App.tsx`
3. Be in the Vercel SPA route allowlist in `vercel.json`
4. Be linked from the Footer's "Legal" column

If any link is broken, GDPR Art. 13 transparency is not satisfied. If `/affiliate-disclosure` is unreachable, the Amazon EU Associates Operating Agreement is violated.

### Bug if violated

A user lands on the site, cannot find the privacy policy from any page, or clicks a footer link and gets a 404. Both block lawful operation.

---

## INV-COMPLIANCE-001 — Sub-processor disclosure must match the running stack

The "Data Processors" list in `src/pages/PrivacyPolicy.tsx` must enumerate every actually-running third-party processor of user data, and nothing else.

A processor named in the policy but not in use is a misrepresentation. A processor in use but not named is a GDPR Art. 28 omission.

Authoritative list: see `docs/LEGAL_COMPLIANCE.md` "Sub-processor accuracy rule".

### Required workflow

When introducing or removing any of:

- Analytics provider
- Hosting / DB provider
- Payment processor
- Error tracker
- Email forwarding/inbox provider
- Any service that touches user-submitted data

…update `src/pages/PrivacyPolicy.tsx` in the **same PR**.

### Bug if violated

A regulator or user audits the policy. Listed vendors don't match what `index.html`, `package.json`, or DNS show. Loss of trust and potential GDPR enforcement.

---

## INV-SPA-ROUTE-001 — SPA route allowlist must match React Router routes

Every `<Route path="/...">` in `src/App.tsx` (except `path="*"`) must appear in the SPA route allowlist regex of `vercel.json`:

```json
{ "src": "^/(...|...|...)$", "dest": "/index.html" }
```

If a route is missing from the allowlist, Vercel returns HTTP 404 (with the SPA body) for that path. Browsers still render the page, but:

- Search engines see 404 and de-index the route
- Direct-link sharing returns 404 in HTTP-strict clients
- Monitoring/uptime checks flag it as broken

### Required workflow

When adding a `<Route>` in `App.tsx`, update the `vercel.json` allowlist in the same PR.

### Verification

```bash
node -e 'fetch("https://prezzreali.mt/<new-path>").then(r => console.log(r.status))'
```

Must print `200`.

### Bug if violated

PR #12 (2026-05-12). Legal pages were live in source, wired in `App.tsx`, but returned 404 in production because `vercel.json` allowlist was stale. SEO impact: legal pages were un-indexable for ~10 minutes between PR #9 merge and PR #12 deploy.

---

## INV-EMAIL-001 — Custom-domain emails must reach a monitored inbox

Email addresses advertised on PrezzReali (`dpo@`, `legal@`, `hello@`, `support@`) must forward to an inbox a human actually reads.

DNS records in Vercel that enforce this:

- `MX @ mx1.forwardemail.net priority 10`
- `MX @ mx2.forwardemail.net priority 10`
- `TXT @ forward-email=saad.lamkadam@gmail.com`
- `TXT @ v=spf1 a mx include:spf.forwardemail.net -all`

If the forwarding rule is removed, `dpo@prezzreali.mt` silently bounces — GDPR Art. 15–22 data-subject requests have no working channel.

### Verification

```bash
dig +short MX prezzreali.mt @1.1.1.1
dig +short TXT prezzreali.mt @1.1.1.1 | grep forward-email
```

Both must return values. Periodically send a real test email from a non-Gmail address and confirm receipt within 60 seconds.

### Bug if violated

A user with a data-subject request sends an email; it bounces or disappears. Failure to respond within one month is a GDPR violation.


---

## INV-SNAPSHOT-001 — Failed hydration must not erase the last confirmed snapshot

The Snapshot Preservation Rule (CLAUDE.md) requires the system to surface two distinct truths when a hydration attempt fails:

- the **latest attempt** (today, possibly failed)
- the **last confirmed snapshot** (yesterday's good data)

`deriveDisplayRow` in `backend/src/services/offerSnapshotReadModel.js` is the boundary that enforces this. Given `{ latestAttempt, lastConfirmed }`, it must:

- never set `displayTotal: null` when `lastConfirmed` is present and the latest attempt is not `DELIVERY_NOT_AVAILABLE_TO_MALTA`
- set `displayState` to `LAST_CONFIRMED_WITH_RECENT_FAILURE` when today failed and yesterday's confirmed is inside the stale window
- set `displayState` to `LAST_CONFIRMED_STALE` when only an outdated confirmed exists
- set `displayState` to `UNAVAILABLE` (no fall-through to lastConfirmed) only when the latest attempt explicitly proves no Malta delivery — a stale confirmed price for an item Amazon now refuses to ship would be misleading
- always include `lastConfirmed` on the returned row when provided, so callers can render the preservation message verbatim

`GET /api/products/:asin/marketplace-display` is the public surface for this contract. Each response is an array of 4 rows (one per marketplace) carrying explicit `displayState` enums.

### Tests

`backend/src/services/offerSnapshotReadModel.test.js`:

- `CONFIRMED_TODAY` / `CONFIRMED_FREE_SHIPPING` paths
- `LAST_CONFIRMED_WITH_RECENT_FAILURE` with explicit `failureReason`
- Preservation works even when failure has no `failureReason` (only a non-confirmable `confidence`)
- `LAST_CONFIRMED_STALE` outside the stale window
- `NEVER_CHECKED` (no data at all)
- `UNAVAILABLE` does **not** fall through to a stored `lastConfirmed`
- `FAILED_NO_PRIOR_CONFIRMED` when latest fails with no prior data
- Preservation invariant: failed today never zeroes-out a stored `lastConfirmed`
- Window boundaries (exact + 1ms past)

### Bug if violated

The Product page would show a fresh-looking "Price unavailable" badge when yesterday's confirmed snapshot still exists, fabricating a state ("we don't know") that contradicts the data ("we knew yesterday, today's refresh failed"). This violates the trust-first promise and the Amazon Shipping Truth Rule's failure-mode distinction.


---

## INV-PRICE-003 — Confidence band must gate display, not ranking

The backend computes `confidenceScore` (0–100) and `confidenceBand`
(`'high' | 'medium' | 'low'`) at response time in
`normalizeMarketplacePrice` (`backend/src/routes/search.js`).

- Band drives **display only**: `'low'` suppresses the price number and
  renders a "Verify on Amazon" affiliate CTA; `'medium'` downgrades the
  badge from "Confirmed" to "Estimated"; `'high'` keeps the confirmed
  display.
- Band MUST NOT affect ranking. `productTier` / `cheapestTotal` /
  `rankProducts` ignore `confidenceBand`. A Tier 0 row with band
  `'low'` still beats a Tier 1 row with band `'high'`.

### Score recipe (display-only)

Starts at 100, deducts:

- Age: `-2 × max(0, ageHours - 0.5)`, capped at `-60`
- Shipping not `confirmed` / `cart-simulated`: `-50`
- Session `session_suspect`: `-30`; `session_unverified`: `-10`
- `priceConsistencyWarning` present: `-25`
- `deliveryVerificationStatus === 'implausible_delivery_time'`: `-100`
- `basePriceVerificationStatus === 'implausible'`: `-100`
- `needsReverification === true` short-circuits to `0`

Band thresholds: `≥80 = high`, `≥50 = medium`, `<50 = low`.

### Tests

- `backend/src/routes/search.confidence.test.js`: 10 score fixtures
  (exact assertions) + ranking regression (Tier 0 band=low still beats
  Tier 1 band=high).
- `src/pages/Product.test.tsx`: band display + precedence under
  `needsReverification`.
- `src/components/CompactOfferCard.test.tsx`: band display on the
  discovery surface.

### Bug if violated

Either a low-confidence row would display a price the system cannot
defend (fake-green), or a high-confidence Tier 1 row would outrank a
confirmed-delivery Tier 0 row — violating the basket / ranking rules.

---

## INV-PRICE-001 — Implausible delivery time must never be displayed as confirmed

Any price row whose `deliveryEstimate` parses to > 45 days for Malta delivery must be flagged `needsReverification=true` with null `shippingPrice` and null `totalPrice`. The UI must render this row as "Reverifying…", never as "Confirmed delivery".

Enforced by:
- `backend/src/services/productHydrator.test.js` (parseDeliveryDays + applyVerificationGuards integration)
- `backend/src/cron/reverificationSweep.test.js` (flagged rows are re-enqueued at HIGH priority every hour)
- `backend/src/workers/refreshWorker.test.js` (`passesAllVerificationGuards` only clears the flag when `shippingPriceSource` is `confirmed` | `cart-simulated` and `basePrice` is plausible)

### Bug if violated

A 60-day Amazon DE delivery line, paired with a plausible €3 shipping figure produced by a bot-degraded session, would surface as a "confirmed Malta total" on the product page. Phase 1 catches this on the next hydration; INV-PRICE-001 plus the hourly sweep ensures the row eventually rights itself even when the bad write predates Phase 1.

---

## INV-PRICE-002 — Cross-marketplace price divergence must be flagged

When a newly hydrated `basePrice` on marketplace X deviates by more than 40% from the median of recent (≤48h) confirmed `basePrice`s on other marketplaces for the same ASIN, the row is persisted but tagged `verificationTier='suspect'` with `priceConsistencyWarning` attached. The UI must render a "Price varies — check Amazon" caveat instead of presenting the row as a confirmed cheapest choice. The reverification sweep does NOT auto-clear `verificationTier='suspect'` — `passesAllVerificationGuards` returns false for suspect rows, so they require a subsequent hydration that produces a consistent price before the flag is dropped.

Enforced by:
- `backend/src/workers/refreshWorker.test.js` (`checkPriceConsistency` + `passesAllVerificationGuards` suspect path)
- `backend/src/services/productHydrator.test.js` (verificationTier propagation)

### Bug if violated

A scraper that misreads a refurbished SKU as the buybox could surface a €40 price on Amazon FR when DE/IT/ES all read €120. Without the consistency guard, FR would rank first as "cheapest confirmed total". With the guard, FR is shown with a `verificationTier='suspect'` badge and never wins the cheapest claim.

---

## INV-SANITY-001 — Every price row writes must pass the sanity gate

Hydration produces price rows from scraped DOM. Some of those rows carry obvious scrape artifacts that the user-facing layer must never have to apologize for. `backend/src/services/priceSanity.js` (`sanitizePriceRow`) is the single, pure, immutable function that gates every row before MongoDB sees it.

Rules:

- `deliveryEstimate` parseable to **> 45 days** → `null`. Amazon cross-EU delivery legitimately never exceeds this; values above 45 (e.g. "54-56 days") are wrong-DOM-node parse errors.
- `shippingPrice > basePrice * 0.6` (both numeric, base positive) → null shipping + total, set `shippingPriceSource: 'suspicious_high'`, `verificationTier: 'suspect'`. Cross-border EU shipping is virtually never 60%+ of the item — this signature catches coupon amounts, installment rows, and price-comparison widgets misidentified as shipping.
- `basePrice <= 0` → null all price fields. €0 is always a scrape error; negative is malformed.

The gate is called once, at the boundary between `hydrate()` and the DB write in `backend/src/workers/refreshWorker.js` (line ~352). All earlier work in `hydrate()` — verification guards, malta-context check, snapshot derivation — runs before sanitize so the gate sees the fully-derived row.

### Migration

`backend/scripts/sanitize-existing-prices.js` applies the same gate retrospectively to every row already in the database. Dry-run by default; `--execute` actually writes. Idempotent — second run produces zero changes.

Run dry-run first:

```bash
node backend/scripts/sanitize-existing-prices.js
# emits JSON: { rowsScanned, rowsChanged, nulledDelivery, nulledShipping, nulledBase, marketplaceBreakdown }

node backend/scripts/sanitize-existing-prices.js --execute
# applies changes; safe to re-run
```

### Tests

`backend/src/services/priceSanity.test.js` (17 tests):

- 54-day delivery → null
- 30-day delivery → unchanged
- Exactly 45-day upper bound → unchanged (cap is strictly `>`)
- Shipping 124.76 on base 70.75 → suspect
- Shipping 8.50 on base 100 → unchanged
- basePrice 0 → all fields null
- basePrice -5 → all fields null
- Immutability: input never mutated
- null / undefined / non-object inputs do not throw
- Non-numeric basePrice (string) is pass-through (no false trigger)
- Optional logger callback fires exactly once per rule triggered

### Frontend pairing

`CompactOfferCard.tsx` renders the honest pending state when no confirmed total exists but a base price is known:

```
from €82.70
+ delivery to Malta not yet confirmed
```

This satisfies the UX Copy Rule prohibition on inventing totals from estimated shipping. Two tests in `CompactOfferCard.test.tsx` lock this in.

### Bug if violated

Without the gate, the catalog accumulates rows like:
- `deliveryEstimate: "54-56 days"` — visible in the UI as a real Amazon promise (it isn't)
- `shippingPrice: €124.76` on a `basePrice: €70.75` item — total appears as €195.51, which is double the real Amazon checkout
- `basePrice: €0` rows show up as suspiciously cheap deals

Any of these violates the trust-first promise of PrezzReali.
