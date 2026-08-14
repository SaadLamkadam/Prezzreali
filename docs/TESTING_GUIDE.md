# Testing Guide

---

## Test Frameworks in Use

| Layer | Framework | Config | Command |
|---|---|---|---|
| Backend unit/integration | Jest (via `node --experimental-vm-modules`) | `backend/package.json` | `cd backend && npm test` |
| Frontend unit/component | Vitest | `vitest.config.ts` | `pnpm test` |
| E2E | Playwright | `playwright.config.ts` | `pnpm exec playwright test` |

---

## Backend Tests

### Location
All backend test files live alongside their source files, named `*.test.js`.

### Running

```bash
cd backend
npm test                          # all tests
npm test -- src/routes/search.test.js   # specific file
npm test -- --testPathPattern=search    # pattern match
```

### What exists and what it proves

| Test File | Proves |
|---|---|
| `routes/search.test.js` | validateQuery, validateLimit, validateCursor, validateMarketplaces, normalizeProductForResponse, rankProducts, relevanceScore, dedupeVariants, filterRelevant, pageProducts, enqueueHydrationForProducts |
| `routes/search.enqueue.test.js` | Hydration enqueue deduplication, self-DoS guard behavior |
| `routes/products.test.js` | validateRehydrateInput, markRowsVerificationPending, rehydrate endpoint behavior |
| `routes/affiliate.test.js` | Affiliate config CRUD |
| `routes/dataQualityPublic.test.js` | Public data quality rollup endpoint |
| `routes/seoLandingPages.test.js` | SEO landing page route generation |
| `config/affiliate.test.js` | Affiliate tag env var validation |
| `config/maltaEgress.test.js` | Egress config assertion |
| `cron/cronHealthCheck.test.js` | Cron health check logic |
| `cron/dailyDeliveryRefresh.test.js` | Daily delivery refresh enqueue |
| `engines/product-resolver.test.js` | ProductResolver class |
| `engines/product-resolver.invariants.test.js` | Invariants: hard_unavailable ⇒ null prices, no totalPrice on estimated shipping |
| `middleware/denyList.test.js` | Sensitive path blocking |
| `services/alerts.test.js` | Alert firing logic |
| `services/amazonSearch.test.js` | Search scrape parsing |
| `services/amazonSession.test.js` | Session management, circuit breaker |
| `services/cacheMetrics.test.js` | Cache metrics recording |
| `services/canaryCheck.test.js` | Canary check logic |
| `services/dataQuality.test.js` | Data quality aggregation |
| `services/experimentMetrics.test.js` | Experiment metrics |
| `services/failureCache.test.js` | Failure caching |
| `services/offerListingScraper.test.js` | Offer listing extraction |
| `services/productHydrator.test.js` | Hydration output normalization |
| `services/shippingCache.test.js` | Shipping cache read/write |
| `services/titleCleaner.test.js` | Title normalization |
| `services/workerMetrics.test.js` | Worker metric recording |
| `workers/refreshWorker.test.js` | shouldSkipAsFresh, job classification |
| `workers/searchRefreshWorker.test.js` | Search cache refresh worker |
| `scripts/deriveHotQueries.test.js` | Hot query derivation |
| `services/__fixtures__/extraction.regression.test.js` | HTML extraction regression: checks real Amazon HTML fixture against expected field values |

### Extraction Regression Fixtures

**Location:** `backend/src/services/__fixtures__/extraction/`

**Purpose:** Catch Amazon DOM changes silently breaking price extraction. Each fixture is a real Amazon HTML file captured from a hydration run. The test passes when the extractor returns expected field values.

**How to add a new fixture:**
1. Set `DUMP_HYDRATION_FAILURES=1` and trigger hydration for the failing product.
2. Find the captured HTML in `backend/dev-captures/`.
3. Copy to `backend/src/services/__fixtures__/extraction/<asin>-<marketplace>-<outcome>.html`.
4. Add entry to `manifest.json` with expected extraction output.
5. Run the regression test.

---

## Frontend Tests

### Location
All frontend test files alongside their source files, named `*.test.ts` or `*.test.tsx`.

### Running

```bash
pnpm test                          # all tests (watch mode in dev)
pnpm test --run                    # single pass
pnpm test -- src/lib/searchScoring # specific file
```

### What exists and what it proves

| Test File | Proves |
|---|---|
| `src/components/AppErrorBoundary.test.tsx` | Error boundary renders fallback on throw |
| `src/components/AvailabilityIndicator.test.tsx` | Availability status label rendering |
| `src/components/ProductCard.test.tsx` | Product card renders prices, availability, affiliate links |
| `src/components/SearchBar.test.tsx` | Search input validation, submission |
| `src/components/SearchFilters.test.tsx` | Filter state, mobile/desktop mode |
| `src/components/ShareButton.test.tsx` | Share URL generation |
| `src/components/compare/CacheFreshnessChip.test.tsx` | Freshness chip renders correct band label |
| `src/components/compare/HydrationProgressStrip.test.tsx` | Progress strip counts pending/hydrated rows |
| `src/hooks/useFilteredProducts.test.ts` | Client-side filter application |
| `src/hooks/useHydrationStream.test.ts` | SSE stream connection and event handling |
| `src/hooks/useHydrationTimeout.test.ts` | Timeout budget logic |
| `src/hooks/useVerificationEta.test.ts` | ETA estimation |
| `src/lib/discoveryEngine.invariants.test.ts` | Discovery engine invariants |
| `src/lib/experiments.test.ts` | Experiment flag logic |
| `src/lib/maltaShippingRestrictions.test.ts` | Shipping restriction detection |
| `src/lib/products/helpers.test.ts` | hasMaltaDelivery, price helpers |
| `src/lib/refreshPolicy.invariants.test.ts` | Refresh policy constants |
| `src/lib/searchScoring.test.ts` | relevanceScore, accessory/refurb penalties |
| `src/lib/seo.test.ts` | SEO meta generation |
| `src/lib/survey/pendingSurvey.test.ts` | Survey localStorage logic |
| `src/pages/Compare.flow.test.tsx` | Compare page user flow |
| `src/pages/Compare.invariants.test.tsx` | Compare page invariants |

---

## E2E Tests

### Location
All E2E tests in `e2e/` directory.

### Running

```bash
# All E2E tests
pnpm exec playwright test

# Specific file
pnpm exec playwright test e2e/golden-path.spec.ts

# With UI (debug mode)
pnpm exec playwright test --ui

# Update visual snapshots
pnpm exec playwright test --update-snapshots
```

### What exists and what it proves

| Test File | Proves |
|---|---|
| `e2e/golden-path.spec.ts` | Core user flow: landing → search → results → Amazon click |
| `e2e/visual-regression.spec.ts` | Visual snapshots for home, compare, how-it-works at 4 breakpoints |
| `e2e/marketplace-audit.spec.ts` | All 4 marketplaces showing in results, filter behavior, affiliate links |
| `e2e/mobile-iphone.spec.ts` | iPhone-sized viewport: load more, filters, product cards |
| `e2e/pending-marketplace-buttons.spec.ts` | Pending hydration rows resolve after wait |
| `e2e/recheck-flow.spec.ts` | Recheck (rehydrate) button triggers update |
| `e2e/stale-click-gate.spec.ts` | StaleClickGate blocks clicks on stale prices |
| `e2e/audit.spec.ts` | General audit of interactive elements |
| `e2e/full-audit.spec.ts` | Comprehensive UI audit with screenshots |
| `e2e/investigate-buttons.spec.ts` | Button presence and behavior audit |
| `e2e/fr-es-hydration-smoke.spec.ts` | FR/ES marketplace hydration smoke test |

### Visual Snapshot Baselines
Baselines stored in `e2e/visual-regression.spec.ts-snapshots/`. Updated with `--update-snapshots`. Screenshots taken at: 320, 768, 1024, 1440px.

---

## What Is NOT Covered

- No unit tests for `routes/contact.js`, `routes/donate.js`
- No integration tests for the full hydration loop (end-to-end from search scrape → worker → confirmed price)
- No load/stress tests
- No full manual WCAG/screen-reader review across every route and locale
- No hosted CI gate; release quality is enforced by the local pre-commit hook,
  Vercel build checks, and `npm run check:release`

---

## Running the Full Verification Suite

```bash
# Backend
cd backend && npm test

# Frontend unit
pnpm test --run

# E2E (requires running app)
pnpm dev &                          # start frontend
cd backend && node src/server.js &  # start backend
pnpm exec playwright test

# Typecheck
pnpm exec tsc --noEmit

# Lint
pnpm exec eslint src
```

---

## Invariant Tests

Two invariant test files enforce non-negotiable rules:

**`backend/src/engines/product-resolver.invariants.test.js`** — verifies:
- `hard_unavailable` ⇒ basePrice/shippingPrice/totalPrice all null
- Confidence < 0.7 when fallback shipping used

**`src/pages/Compare.invariants.test.tsx`** — verifies:
- Products with `needsHydration: true` don't show confirmed total
- Ranking does not put unconfirmed products above confirmed ones

**`src/lib/refreshPolicy.invariants.test.ts`** — verifies:
- Freshness policy constants are consistent

**`src/lib/discoveryEngine.invariants.test.ts`** — verifies:
- Discovery candidates don't leak into comparison view as verified products

If any invariant test fails, treat it as a P0 defect.
