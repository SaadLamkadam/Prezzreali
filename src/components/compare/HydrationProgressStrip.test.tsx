/**
 * Progress strip — the global "Confirming Malta delivery" indicator above
 * the result grid.
 *
 * Bug it guards: when a marketplace's hydration job never resolves (Amazon
 * 503, dead ASIN, network blip), the strip used to spin forever. The
 * `hydrationTimedOut` prop is the safety net — when true, the strip must
 * force-complete regardless of pending rows.
 */

import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { HydrationProgressStrip } from './HydrationProgressStrip';
import type { Product } from '@/types/product';

function product(prices: Product['prices']): { product: Product; searchResult: unknown } {
  return {
    product: {
      id: 'B000TEST',
      asin: 'B000TEST',
      canonicalTitle: 'Test',
      canonicalImage: '',
      category: 'Electronics',
      prices,
    } as Product,
    searchResult: {} as unknown,
  };
}

describe('HydrationProgressStrip', () => {
  it('returns null when there are no results to report on', () => {
    const { container } = render(
      <HydrationProgressStrip results={[]} hydrationTimedOut={false} />
    );
    expect(container.firstChild).toBeNull();
  });

  it('shows in-progress state while any market still has needsHydration=true', () => {
    const results = [
      product([
        {
          marketplace: 'DE',
          basePrice: 100,
          shippingPrice: 5,
          totalPrice: 105,
          currency: '€',
          availabilityStatus: 'available',
          deliveryEstimate: null,
          affiliateUrl: null,
          lastChecked: new Date(),
          needsHydration: false,
        },
        {
          marketplace: 'IT',
          basePrice: null,
          shippingPrice: null,
          totalPrice: null,
          currency: '€',
          availabilityStatus: 'available',
          deliveryEstimate: null,
          affiliateUrl: null,
          lastChecked: new Date(),
          needsHydration: true,
        },
      ] as Product['prices']),
    ];
    render(<HydrationProgressStrip results={results as never} hydrationTimedOut={false} />);
    expect(screen.queryByText(/Malta delivery confirmed/i)).toBeNull();
  });

  it('force-completes when hydrationTimedOut=true even though rows are still pending', () => {
    const results = [
      product([
        {
          marketplace: 'DE',
          basePrice: null,
          shippingPrice: null,
          totalPrice: null,
          currency: '€',
          availabilityStatus: 'available',
          deliveryEstimate: null,
          affiliateUrl: null,
          lastChecked: new Date(),
          needsHydration: true,
        },
      ] as Product['prices']),
    ];
    const { container } = render(
      <HydrationProgressStrip results={results as never} hydrationTimedOut={true} />
    );
    // No spinner when force-complete.
    const spinner = container.querySelector('.animate-spin');
    expect(spinner).toBeNull();
  });
});
