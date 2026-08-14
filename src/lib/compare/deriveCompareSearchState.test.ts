/**
 * Truth contract for the /compare presentation state machine. These
 * tests exist to prevent the contradictions the page used to render —
 * "0 matches" while a catalog hit was visible, "Best Deal (Malta Total)"
 * with no Malta totals, a 0/4 hydration meter on rows nothing wants to
 * hydrate.
 */

import { describe, expect, it } from 'vitest';
import { deriveCompareSearchState } from './deriveCompareSearchState';
import type { Product } from '@/types/product';

function makeProduct(asin: string, verified: boolean): Product {
  return {
    asin,
    canonicalTitle: `Product ${asin}`,
    canonicalImage: '',
    category: 'Electronics',
    condition: 'new',
    prices: [
      {
        marketplace: 'DE',
        basePrice: 100,
        shippingPrice: verified ? 5 : null,
        totalPrice: verified ? 105 : null,
        currency: '€',
        availabilityStatus: 'available',
        deliveryEstimate: null,
        affiliateUrl: 'https://example.test',
        lastChecked: '2026-05-09T00:00:00Z',
        needsHydration: false,
        shippingPriceSource: verified ? 'confirmed' : 'checkout-only',
      },
    ],
  } as unknown as Product;
}

const idleSearch = { isLoading: false, isError: false, mode: 'catalog' as const };

describe('deriveCompareSearchState', () => {
  it('returns EMPTY_QUERY for an empty query string', () => {
    const out = deriveCompareSearchState({
      query: '',
      filteredProducts: [],
      rawProducts: [],
      deliveryFilter: 'malta-only',
      liveSearch: idleSearch,
      asinRedirecting: false,
    });
    expect(out.state).toBe('EMPTY_QUERY');
    expect(out.shouldShowSortControls).toBe(false);
    expect(out.shouldShowHydrationMeter).toBe(false);
    expect(out.resultCountKey).toBeNull();
  });

  it('returns ASIN_REDIRECTING when an ASIN is being routed away', () => {
    const out = deriveCompareSearchState({
      query: 'B0DEVIPH15',
      filteredProducts: [],
      rawProducts: [],
      deliveryFilter: 'malta-only',
      liveSearch: idleSearch,
      asinRedirecting: true,
    });
    expect(out.state).toBe('ASIN_REDIRECTING');
  });

  it('returns LOADING during the first request', () => {
    const out = deriveCompareSearchState({
      query: 'iphone',
      filteredProducts: [],
      rawProducts: [],
      deliveryFilter: 'malta-only',
      liveSearch: { ...idleSearch, isLoading: true },
      asinRedirecting: false,
    });
    expect(out.state).toBe('LOADING');
  });

  it('returns ERROR when the search call fails', () => {
    const out = deriveCompareSearchState({
      query: 'iphone',
      filteredProducts: [],
      rawProducts: [],
      deliveryFilter: 'malta-only',
      liveSearch: { ...idleSearch, isError: true },
      asinRedirecting: false,
    });
    expect(out.state).toBe('ERROR');
  });

  it('returns CATALOG_HIDDEN_BY_DELIVERY_FILTER when Malta-only strips every catalog match', () => {
    const out = deriveCompareSearchState({
      query: 'iphone',
      filteredProducts: [],
      rawProducts: [makeProduct('B0DEVIPH15', false)],
      deliveryFilter: 'malta-only',
      liveSearch: idleSearch,
      asinRedirecting: false,
    });
    expect(out.state).toBe('CATALOG_HIDDEN_BY_DELIVERY_FILTER');
    expect(out.shouldShowCatalogRecovery).toBe(true);
    expect(out.shouldShowGenericNoResults).toBe(false);
    // The page must NOT advertise a count or sort controls in this state —
    // the only honest statement is "your filter hid the catalog match".
    expect(out.resultCountKey).toBeNull();
    expect(out.shouldShowSortControls).toBe(false);
    // Idle catalog data → no meter (would just sit at 0/N).
    expect(out.shouldShowHydrationMeter).toBe(false);
  });

  it('keeps the hydration meter visible in CATALOG_HIDDEN_BY_DELIVERY_FILTER when hidden rows are mid-hydration', () => {
    const product = makeProduct('B0HYDRATING', false);
    product.prices[0].needsHydration = true;
    const out = deriveCompareSearchState({
      query: 'kindle',
      filteredProducts: [],
      rawProducts: [product],
      deliveryFilter: 'malta-only',
      liveSearch: idleSearch,
      asinRedirecting: false,
    });
    expect(out.state).toBe('CATALOG_HIDDEN_BY_DELIVERY_FILTER');
    expect(out.shouldShowHydrationMeter).toBe(true);
    expect(out.shouldShowCatalogRecovery).toBe(true);
  });

  it('returns NO_RESULTS when no catalog matches exist (filter is not the cause)', () => {
    const out = deriveCompareSearchState({
      query: 'iphone',
      filteredProducts: [],
      rawProducts: [],
      deliveryFilter: 'all',
      liveSearch: idleSearch,
      asinRedirecting: false,
    });
    expect(out.state).toBe('NO_RESULTS');
    expect(out.shouldShowGenericNoResults).toBe(true);
    expect(out.shouldShowCatalogRecovery).toBe(false);
  });

  it('returns CATALOG_UNVERIFIED_RESULTS when results show but no row has verified Malta delivery', () => {
    const seed = makeProduct('B0DEVIPH15', false);
    const out = deriveCompareSearchState({
      query: 'iphone',
      filteredProducts: [seed],
      rawProducts: [seed],
      deliveryFilter: 'all',
      liveSearch: idleSearch,
      asinRedirecting: false,
    });
    expect(out.state).toBe('CATALOG_UNVERIFIED_RESULTS');
    expect(out.cardMode).toBe('catalog-match-card');
    expect(out.resultCountKey).toBe('catalogMatchOne');
    expect(out.resultCountValue).toBe(1);
    // No verified row → no Malta-total sort, no hydration meter on idle
    // (non-hydrating) catalog data.
    expect(out.shouldShowSortControls).toBe(false);
    expect(out.shouldShowHydrationMeter).toBe(false);
  });

  it('keeps the hydration meter visible during in-flight hydration even if zero rows are verified yet', () => {
    // Real fresh-ingest case: a product with hydration mid-flight. The
    // truth is "we are actively verifying" — the meter exists to
    // communicate that, so hiding it here would lie about the work.
    const product = makeProduct('B0HYDRATING', false);
    product.prices[0].needsHydration = true;
    const out = deriveCompareSearchState({
      query: 'kindle',
      filteredProducts: [product],
      rawProducts: [product],
      deliveryFilter: 'all',
      liveSearch: idleSearch,
      asinRedirecting: false,
    });
    expect(out.state).toBe('CATALOG_UNVERIFIED_RESULTS');
    expect(out.shouldShowHydrationMeter).toBe(true);
    expect(out.shouldShowSortControls).toBe(false);
  });

  it('uses catalogMatchMany for >1 unverified catalog rows', () => {
    const a = makeProduct('B0DEVIPH15', false);
    const b = makeProduct('B0DEVTV001', false);
    const out = deriveCompareSearchState({
      query: 'iphone',
      filteredProducts: [a, b],
      rawProducts: [a, b],
      deliveryFilter: 'all',
      liveSearch: idleSearch,
      asinRedirecting: false,
    });
    expect(out.resultCountKey).toBe('catalogMatchMany');
    expect(out.resultCountValue).toBe(2);
  });

  it('returns VERIFIED_RESULTS when every result has verified Malta delivery', () => {
    const verified = makeProduct('B0CONFIRMD1', true);
    const out = deriveCompareSearchState({
      query: 'iphone',
      filteredProducts: [verified],
      rawProducts: [verified],
      deliveryFilter: 'malta-only',
      liveSearch: idleSearch,
      asinRedirecting: false,
    });
    expect(out.state).toBe('VERIFIED_RESULTS');
    expect(out.cardMode).toBe('product-card');
    expect(out.shouldShowSortControls).toBe(true);
    expect(out.shouldShowHydrationMeter).toBe(true);
    expect(out.resultCountKey).toBe('matchOne');
  });

  it('returns MIXED_RESULTS when some rows are verified and some are not', () => {
    const a = makeProduct('B0DEVIPH15', false);
    const b = makeProduct('B0CONFIRMD1', true);
    const out = deriveCompareSearchState({
      query: 'iphone',
      filteredProducts: [a, b],
      rawProducts: [a, b],
      deliveryFilter: 'all',
      liveSearch: idleSearch,
      asinRedirecting: false,
    });
    expect(out.state).toBe('MIXED_RESULTS');
    expect(out.cardMode).toBe('mixed');
    expect(out.shouldShowSortControls).toBe(true);
    expect(out.shouldShowHydrationMeter).toBe(true);
    expect(out.resultCountValue).toBe(2);
  });

  it('flags stale when mode is scraped-cached (independent of state)', () => {
    const verified = makeProduct('B0CONFIRMD1', true);
    const out = deriveCompareSearchState({
      query: 'iphone',
      filteredProducts: [verified],
      rawProducts: [verified],
      deliveryFilter: 'malta-only',
      liveSearch: { isLoading: false, isError: false, mode: 'scraped-cached' },
      asinRedirecting: false,
    });
    expect(out.state).toBe('VERIFIED_RESULTS');
    expect(out.stale).toBe(true);
  });

  it('flags stale when liveSearch reports degraded', () => {
    const out = deriveCompareSearchState({
      query: 'iphone',
      filteredProducts: [],
      rawProducts: [],
      deliveryFilter: 'all',
      liveSearch: { isLoading: false, isError: false, mode: 'scraped-live', degraded: true },
      asinRedirecting: false,
    });
    expect(out.stale).toBe(true);
  });

  it('catalog-hidden-by-filter takes precedence over no-results when raw rows exist', () => {
    // Regression guard: the old "0 matches" bug was exactly this branch
    // resolving to NO_RESULTS instead of the recovery state.
    const seed = makeProduct('B0DEVIPH15', false);
    const out = deriveCompareSearchState({
      query: 'iphone',
      filteredProducts: [],
      rawProducts: [seed],
      deliveryFilter: 'malta-only',
      liveSearch: idleSearch,
      asinRedirecting: false,
    });
    expect(out.state).toBe('CATALOG_HIDDEN_BY_DELIVERY_FILTER');
    expect(out.state).not.toBe('NO_RESULTS');
  });
});
