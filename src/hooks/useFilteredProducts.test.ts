/**
 * Tests for useFilteredProducts — the v1 honesty contract.
 *
 * Two behaviors that ship in the same release:
 *  1. `freeShippingOnly` only counts CONFIRMED €0 rows. Inferred-free
 *     rows (no shipping line in the page) are excluded — they're soft
 *     signal and surfacing them under a "free" badge would lie.
 *  2. `inStockOnly` excludes products whose every row is `no_malta_shipping`.
 *     Already shipped — locked here so a future refactor can't regress it.
 */

import { describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useFilteredProducts } from './useFilteredProducts';
import type { Product, MarketplacePrice, AvailabilityStatus, Marketplace } from '@/types/product';
import type { SearchFilters } from '@/types/filters';

function priceRow(overrides: Partial<MarketplacePrice> = {}): MarketplacePrice {
  return {
    marketplace: 'DE' as Marketplace,
    basePrice: 10,
    shippingPrice: null,
    totalPrice: null,
    currency: '€',
    availabilityStatus: 'available' as AvailabilityStatus,
    deliveryEstimate: null,
    affiliateUrl: null,
    lastChecked: new Date(),
    needsHydration: false,
    ...overrides,
  };
}

function product(asin: string, prices: MarketplacePrice[]): Product {
  return {
    id: asin,
    asin,
    canonicalTitle: `Product ${asin}`,
    canonicalImage: '',
    category: 'Electronics',
    prices,
  };
}

const baseFilters: SearchFilters = {
  sort: 'best-deal',
  inStockOnly: false,
  freeShippingOnly: false,
};

describe('freeShippingOnly — confirmed-only', () => {
  it('keeps products whose €0 row is shippingPriceSource="confirmed"', () => {
    const products: Product[] = [
      product('A_CONFIRMED', [priceRow({ shippingPrice: 0, totalPrice: 10, shippingPriceSource: 'confirmed' })]),
      product('B_INFERRED',  [priceRow({ shippingPrice: 0, totalPrice: 10, shippingPriceSource: 'inferred' })]),
      product('C_PAID',      [priceRow({ shippingPrice: 4.99, totalPrice: 14.99, shippingPriceSource: 'confirmed' })]),
      product('D_NO_SOURCE', [priceRow({ shippingPrice: 0, totalPrice: 10 /* no source field */ })]),
    ];

    const { result } = renderHook(() =>
      useFilteredProducts(products, { ...baseFilters, freeShippingOnly: true })
    );

    expect(result.current.map(p => p.asin)).toEqual(['A_CONFIRMED']);
  });

  it('hides inferred-free products even though shippingPrice is 0', () => {
    const products: Product[] = [
      product('INFERRED_ONLY', [priceRow({ shippingPrice: 0, totalPrice: 10, shippingPriceSource: 'inferred' })]),
    ];

    const { result } = renderHook(() =>
      useFilteredProducts(products, { ...baseFilters, freeShippingOnly: true })
    );

    expect(result.current).toHaveLength(0);
  });

  it('hides products where the only €0 row is unhydrated', () => {
    const products: Product[] = [
      product('UNHYD', [priceRow({ shippingPrice: 0, totalPrice: 10, shippingPriceSource: 'confirmed', needsHydration: true })]),
    ];

    const { result } = renderHook(() =>
      useFilteredProducts(products, { ...baseFilters, freeShippingOnly: true })
    );

    expect(result.current).toHaveLength(0);
  });

  it('does not run the filter when freeShippingOnly is false', () => {
    const products: Product[] = [
      product('A', [priceRow({ shippingPrice: 0, totalPrice: 10, shippingPriceSource: 'inferred' })]),
      product('B', [priceRow({ shippingPrice: 4.99, totalPrice: 14.99 })]),
    ];

    const { result } = renderHook(() =>
      useFilteredProducts(products, { ...baseFilters, freeShippingOnly: false })
    );

    expect(result.current.map(p => p.asin).sort()).toEqual(['A', 'B']);
  });
});

describe('inStockOnly — excludes Malta-blocked-only products', () => {
  it('hides products where every row is no_malta_shipping', () => {
    const products: Product[] = [
      product('BLOCKED', [
        priceRow({ marketplace: 'DE', availabilityStatus: 'no_malta_shipping' }),
        priceRow({ marketplace: 'IT', availabilityStatus: 'no_malta_shipping' }),
      ]),
      product('MIXED', [
        priceRow({ marketplace: 'DE', availabilityStatus: 'no_malta_shipping' }),
        priceRow({ marketplace: 'IT', availabilityStatus: 'available' }),
      ]),
    ];

    const { result } = renderHook(() =>
      useFilteredProducts(products, { ...baseFilters, inStockOnly: true })
    );

    expect(result.current.map(p => p.asin)).toEqual(['MIXED']);
  });
});
