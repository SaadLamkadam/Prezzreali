import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { VerificationMeter } from './VerificationMeter';
import type { Product } from '@/types/product';
import type { SearchResultLike } from '@/lib/compare/wrapResults';

vi.mock('@/lib/i18n/LocaleContext', () => ({
  useLocale: () => ({
    t: (key: string, vars?: Record<string, string>) => {
      if (key === 'verify.complete') return 'Prices checked';
      if (key === 'verify.inProgressEta') {
        return `Checking prices · ${vars?.confirmed}/${vars?.total} · ~${vars?.seconds}s remaining`;
      }
      if (key === 'verify.inProgressWarmup') return `Checking catalog · ${vars?.confirmed}/${vars?.total} done`;
      if (key === 'verify.partial') return 'Prices from catalog — some marketplaces could not be checked';
      if (key === 'verify.partialNone') return 'Some marketplaces could not be checked — prices shown are catalog snapshots';
      return key;
    },
  }),
}));

function result(prices: Product['prices']): SearchResultLike {
  return {
    product: {
      id: 'B000TEST',
      asin: 'B000TEST',
      canonicalTitle: 'Test product',
      canonicalImage: '',
      category: 'Electronics',
      prices,
    },
    searchResult: {
      score: 100,
      matchedTokens: [],
      unmatchedQueryTokens: [],
      strongMatches: [],
      weakMatches: [],
      isRelatedOnly: false,
      matchQuality: 'exact',
      dimensionallyCompatible: true,
      dimensionalConflicts: [],
      queryDimensions: {},
      productDimensions: {},
    },
  };
}

const basePrice = {
  marketplace: 'DE' as const,
  basePrice: 100,
  shippingPrice: 5,
  totalPrice: 105,
  currency: '€',
  availabilityStatus: 'available' as const,
  deliveryEstimate: null,
  affiliateUrl: null,
  lastChecked: new Date(),
};

describe('VerificationMeter', () => {
  it('counts only confirmed or cart-simulated delivered totals as confirmed', () => {
    render(
      <VerificationMeter
        results={[
          result([
            { ...basePrice, marketplace: 'DE', shippingPriceSource: 'confirmed' },
            { ...basePrice, marketplace: 'IT', shippingPriceSource: 'cart-simulated' },
            { ...basePrice, marketplace: 'FR', shippingPriceSource: 'inferred' },
            { ...basePrice, marketplace: 'ES', shippingPriceSource: 'confirmed', needsReverification: true },
          ]),
        ]}
        hydrationTimedOut={false}
        searchStartedAt={Date.now() - 2000}
      />,
    );

    expect(screen.getAllByText(/2\/4/).length).toBeGreaterThan(0);
  });

  it('does not mark checkout-only rows with base price as complete', () => {
    render(
      <VerificationMeter
        results={[
          result([
            {
              ...basePrice,
              shippingPrice: null,
              totalPrice: null,
              shippingPriceSource: 'checkout-only',
              verificationTier: 'checkout-only',
            },
          ]),
        ]}
        hydrationTimedOut={true}
      />,
    );

    expect(screen.getAllByText(/0\/1/).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Prices checked/)).not.toBeInTheDocument();
  });

  it('renders complete only when every row has a trusted delivered total', () => {
    render(
      <VerificationMeter
        results={[
          result([
            { ...basePrice, marketplace: 'DE', shippingPriceSource: 'confirmed' },
            { ...basePrice, marketplace: 'IT', shippingPriceSource: 'cart-simulated' },
          ]),
        ]}
        hydrationTimedOut={false}
      />,
    );

    expect(screen.getByText(/Prices checked · 2\/2/)).toBeInTheDocument();
  });
});
