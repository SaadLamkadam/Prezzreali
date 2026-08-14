/**
 * Single deterministic decision layer for /compare. Turns the live search
 * inputs into one named state plus the few derived flags Compare.tsx
 * needs to render without contradicting itself.
 *
 * Why: the page used to mix signals — "1 match · prices checked",
 * "Best Deal (Malta Total)", a 0/4 hydration meter, and a
 * CatalogMatchCard could all appear on the same screen. Each was
 * locally truthful but together they implied a verified comparison
 * where there wasn't one. This module forces the page to commit to one
 * story per render.
 *
 * Pure on purpose: zero React, zero IO, zero locale lookups. Lets the
 * unit tests pin the truth contract without mounting components.
 */

import type { Product } from '@/types/product';

export type CompareSearchState =
  | 'EMPTY_QUERY'
  | 'ASIN_REDIRECTING'
  | 'LOADING'
  | 'ERROR'
  | 'NO_RESULTS'
  | 'CATALOG_HIDDEN_BY_DELIVERY_FILTER'
  | 'CATALOG_UNVERIFIED_RESULTS'
  | 'MIXED_RESULTS'
  | 'VERIFIED_RESULTS';

export type CompareCardMode = 'product-card' | 'catalog-match-card' | 'mixed' | 'none';

export type CompareCountKey =
  | 'matchOne'
  | 'matchMany'
  | 'catalogMatchOne'
  | 'catalogMatchMany'
  | null;

export interface CompareSearchPresentation {
  state: CompareSearchState;
  /**
   * True when the underlying data is a stale cached payload (mode
   * `scraped-cached` and the live refresh failed or hasn't completed).
   * Independent of `state` because every state can be served from a
   * stale cache.
   */
  stale: boolean;
  cardMode: CompareCardMode;
  shouldShowHydrationMeter: boolean;
  shouldShowSortControls: boolean;
  shouldShowCatalogRecovery: boolean;
  shouldShowGenericNoResults: boolean;
  resultCountKey: CompareCountKey;
  resultCountValue: number;
}

export interface CompareSearchInputs {
  query: string;
  /** Result rows after the user's filters have been applied. */
  filteredProducts: Product[];
  /** Result rows BEFORE filters — used to detect "filter hid catalog matches". */
  rawProducts: Product[];
  /** Currently active delivery filter — only `'malta-only'` produces the recovery state. */
  deliveryFilter: string;
  liveSearch: {
    isLoading: boolean;
    isError: boolean;
    mode?: 'catalog' | 'scraped-live' | 'scraped-cached' | 'amazon-search';
    degraded?: boolean;
  };
  /** True when Compare detected an ASIN/URL and is navigating to /product/:asin. */
  asinRedirecting: boolean;
}

function hasVerifiedMaltaDelivery(product: Product): boolean {
  return (product.prices || []).some(
    (p) =>
      p.availabilityStatus === 'available' &&
      p.needsHydration !== true &&
      p.shippingPrice !== null,
  );
}

function hasHydrationInFlight(product: Product): boolean {
  return (product.prices || []).some((p) => p.needsHydration === true);
}

function emptyPresentation(state: CompareSearchState, stale = false): CompareSearchPresentation {
  return {
    state,
    stale,
    cardMode: 'none',
    shouldShowHydrationMeter: false,
    shouldShowSortControls: false,
    shouldShowCatalogRecovery: false,
    shouldShowGenericNoResults: false,
    resultCountKey: null,
    resultCountValue: 0,
  };
}

export function deriveCompareSearchState(
  inputs: CompareSearchInputs,
): CompareSearchPresentation {
  const {
    query,
    filteredProducts,
    rawProducts,
    deliveryFilter,
    liveSearch,
    asinRedirecting,
  } = inputs;

  const stale = liveSearch.mode === 'scraped-cached' || liveSearch.degraded === true;

  if (asinRedirecting) {
    return emptyPresentation('ASIN_REDIRECTING', stale);
  }

  if (!query || query.trim().length === 0) {
    return emptyPresentation('EMPTY_QUERY', stale);
  }

  if (liveSearch.isLoading) {
    return emptyPresentation('LOADING', stale);
  }

  if (liveSearch.isError) {
    return emptyPresentation('ERROR', stale);
  }

  // Recovery: catalog matches exist but the Malta-only delivery filter
  // hid every one because no marketplace has verified shipping yet.
  if (
    rawProducts.length > 0 &&
    filteredProducts.length === 0 &&
    deliveryFilter === 'malta-only'
  ) {
    // If hydration is mid-flight on the hidden rows the user deserves
    // to see the meter — those rows might come back into the filtered
    // set once shipping is confirmed. Hiding it would lie about idle.
    const hiddenInFlight = rawProducts.some(hasHydrationInFlight);
    return {
      ...emptyPresentation('CATALOG_HIDDEN_BY_DELIVERY_FILTER', stale),
      shouldShowCatalogRecovery: true,
      shouldShowHydrationMeter: hiddenInFlight,
    };
  }

  if (filteredProducts.length === 0) {
    return {
      ...emptyPresentation('NO_RESULTS', stale),
      shouldShowGenericNoResults: true,
    };
  }

  const verifiedCount = filteredProducts.filter(hasVerifiedMaltaDelivery).length;
  const inFlightCount = filteredProducts.filter(hasHydrationInFlight).length;
  const total = filteredProducts.length;

  if (verifiedCount === 0) {
    return {
      state: 'CATALOG_UNVERIFIED_RESULTS',
      stale,
      cardMode: 'catalog-match-card',
      // No verified row → no Malta-total sort. The hydration meter is
      // allowed to show only when work is genuinely in flight (any row
      // has needsHydration=true). For idle catalog-only data (seed, dry
      // ingest) the meter would just sit at "0/N" forever and is hidden.
      shouldShowHydrationMeter: inFlightCount > 0,
      shouldShowSortControls: false,
      shouldShowCatalogRecovery: false,
      shouldShowGenericNoResults: false,
      resultCountKey: total === 1 ? 'catalogMatchOne' : 'catalogMatchMany',
      resultCountValue: total,
    };
  }

  if (verifiedCount < total) {
    return {
      state: 'MIXED_RESULTS',
      stale,
      cardMode: 'mixed',
      // Some rows have hydration in flight or partially confirmed prices —
      // the meter is genuinely informative here.
      shouldShowHydrationMeter: true,
      shouldShowSortControls: true,
      shouldShowCatalogRecovery: false,
      shouldShowGenericNoResults: false,
      resultCountKey: total === 1 ? 'matchOne' : 'matchMany',
      resultCountValue: total,
    };
  }

  return {
    state: 'VERIFIED_RESULTS',
    stale,
    cardMode: 'product-card',
    shouldShowHydrationMeter: true,
    shouldShowSortControls: true,
    shouldShowCatalogRecovery: false,
    shouldShowGenericNoResults: false,
    resultCountKey: total === 1 ? 'matchOne' : 'matchMany',
    resultCountValue: total,
  };
}
