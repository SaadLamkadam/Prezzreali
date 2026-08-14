import { describe, it, expect } from 'vitest';
import {
  searchProducts,
  filterRelevantResults,
  extractDimensions,
  queryHasDimensions,
  normalizeQuery,
  normalizeTitle,
} from './searchScoring';
import type { Product } from '@/types/product';

const testProducts: Product[] = [
  {
    id: 'B0123456789',
    asin: 'B0123456789',
    canonicalTitle: 'iPhone 14 Pro Max (512GB, Gold)',
    canonicalImage: 'https://example.com/iphone14.jpg',
    category: 'Electronics',
    prices: [{ marketplace: 'DE', basePrice: 1099, totalPrice: 1099, currency: '€', availabilityStatus: 'available', shippingPrice: null, deliveryEstimate: null, affiliateUrl: null, lastChecked: new Date() }],
  },
  {
    id: 'B0234567890',
    asin: 'B0234567890',
    canonicalTitle: 'iPhone 15 Pro (256GB, Silver)',
    canonicalImage: 'https://example.com/iphone15.jpg',
    category: 'Electronics',
    prices: [{ marketplace: 'IT', basePrice: 999, totalPrice: 999, currency: '€', availabilityStatus: 'available', shippingPrice: null, deliveryEstimate: null, affiliateUrl: null, lastChecked: new Date() }],
  },
  {
    id: 'B0234567891',
    asin: 'B0234567891',
    canonicalTitle: 'Anker iPhone Charger Fast Charge GAN 50W',
    canonicalImage: 'https://example.com/charger.jpg',
    category: 'Electronics',
    prices: [{ marketplace: 'DE', basePrice: 29, totalPrice: 29, currency: '€', availabilityStatus: 'available', shippingPrice: null, deliveryEstimate: null, affiliateUrl: null, lastChecked: new Date() }],
  },
  {
    id: 'B0234567892',
    asin: 'B0234567892',
    canonicalTitle: 'Spigen Tough Armor iPhone 15 Case',
    canonicalImage: 'https://example.com/case.jpg',
    category: 'Electronics',
    prices: [{ marketplace: 'DE', basePrice: 19, totalPrice: 19, currency: '€', availabilityStatus: 'available', shippingPrice: null, deliveryEstimate: null, affiliateUrl: null, lastChecked: new Date() }],
  },
  {
    id: 'B0345678901',
    asin: 'B0345678901',
    canonicalTitle: 'Samsung Galaxy S24 Ultra',
    canonicalImage: 'https://example.com/s24.jpg',
    category: 'Electronics',
    prices: [{ marketplace: 'FR', basePrice: 1299, totalPrice: 1299, currency: '€', availabilityStatus: 'available', shippingPrice: null, deliveryEstimate: null, affiliateUrl: null, lastChecked: new Date() }],
  },
  {
    id: 'B0456789012',
    asin: 'B0456789012',
    canonicalTitle: 'MacBook Pro 16-inch M4 Max (512GB)',
    canonicalImage: 'https://example.com/mbp.jpg',
    category: 'Electronics',
    prices: [{ marketplace: 'DE', basePrice: 3499, totalPrice: 3499, currency: '€', availabilityStatus: 'available', shippingPrice: null, deliveryEstimate: null, affiliateUrl: null, lastChecked: new Date() }],
  },
  {
    id: 'B0567890123',
    asin: 'B0567890123',
    canonicalTitle: 'Dell XPS 13 Plus 13.3-inch FHD (512GB)',
    canonicalImage: 'https://example.com/xps.jpg',
    category: 'Electronics',
    prices: [{ marketplace: 'ES', basePrice: 1299, totalPrice: 1299, currency: '€', availabilityStatus: 'available', shippingPrice: null, deliveryEstimate: null, affiliateUrl: null, lastChecked: new Date() }],
  },
  {
    id: 'B0678901234',
    asin: 'B0678901234',
    canonicalTitle: 'Sony PlayStation 5 Console Slim Disc Edition',
    canonicalImage: 'https://example.com/ps5.jpg',
    category: 'Gaming',
    prices: [{ marketplace: 'DE', basePrice: 499, totalPrice: 499, currency: '€', availabilityStatus: 'available', shippingPrice: null, deliveryEstimate: null, affiliateUrl: null, lastChecked: new Date() }],
  },
  {
    id: 'B0789012345',
    asin: 'B0789012345',
    canonicalTitle: 'Sony DualSense Wireless Controller for PlayStation 5',
    canonicalImage: 'https://example.com/controller.jpg',
    category: 'Gaming',
    prices: [{ marketplace: 'IT', basePrice: 69, totalPrice: 69, currency: '€', availabilityStatus: 'available', shippingPrice: null, deliveryEstimate: null, affiliateUrl: null, lastChecked: new Date() }],
  },
  {
    id: 'B0890123456',
    asin: 'B0890123456',
    canonicalTitle: 'PULSE 3D Wireless Headset for PS5',
    canonicalImage: 'https://example.com/headset.jpg',
    category: 'Gaming',
    prices: [{ marketplace: 'FR', basePrice: 89, totalPrice: 89, currency: '€', availabilityStatus: 'available', shippingPrice: null, deliveryEstimate: null, affiliateUrl: null, lastChecked: new Date() }],
  },
];

describe('Search Scoring — Relevance Validation', () => {
  it('scores specific model queries (iphone 14 pro) higher than generic queries (iphone)', () => {
    const specificResults = searchProducts('iphone 14 pro', testProducts);
    const genericResults = searchProducts('iphone', testProducts);

    const iphone14Pro = specificResults.find((r) => r.product.asin === 'B0123456789');
    const iphone15Pro = specificResults.find((r) => r.product.asin === 'B0234567890');

    // Specific query should rank iPhone 14 Pro higher than iPhone 15 Pro
    expect(iphone14Pro?.searchResult.score).toBeGreaterThan(iphone15Pro?.searchResult.score || 0);
  });

  it('respects dimensional constraints (16-inch laptop)', () => {
    const results = searchProducts('16 inch macbook', testProducts);
    const relevant = filterRelevantResults(results, false);

    // 16-inch MacBook should rank highest
    const macbook16 = relevant.find((r) => r.product.canonicalTitle.includes('16-inch'));
    const xps13 = relevant.find((r) => r.product.canonicalTitle.includes('13.3-inch'));

    // If both are present, 16-inch should rank higher
    if (macbook16 && xps13) {
      expect(macbook16.searchResult.score).toBeGreaterThan(xps13.searchResult.score);
    } else {
      // At minimum, 16-inch MacBook should be in results
      expect(macbook16).toBeDefined();
    }
  });

  it('handles storage dimension queries (512gb)', () => {
    const dimensions = extractDimensions('iphone 512gb');
    expect(dimensions.storageGB).toBe(512);

    const results = searchProducts('iphone 512gb', testProducts);
    const iphone14Pro = results.find((r) => r.product.asin === 'B0123456789');
    const iphone15Pro = results.find((r) => r.product.asin === 'B0234567890');

    // 512GB variant should rank higher
    expect(iphone14Pro?.searchResult.score).toBeGreaterThan(iphone15Pro?.searchResult.score || 0);
  });

  it('does not rank cross-category products (generic query "iphone")', () => {
    const results = searchProducts('iphone', testProducts);
    const relevant = filterRelevantResults(results, false);

    // Should only get iPhone-family results, not Samsung or MacBook. Accessories
    // may still appear lower, the same way Amazon keeps related accessories in
    // the browse set.
    const titles = relevant.map((r) => r.product.canonicalTitle);
    expect(
      titles.some((title) => /samsung|macbook|dell|playstation|dualsense|headset/i.test(title)),
      titles.join(' | ')
    ).toBe(false);
  });

  it('distinguishes exact matches from partial matches', () => {
    const results = searchProducts('iphone 14 pro max 512gb', testProducts);
    const exactMatch = results.find((r) => r.product.asin === 'B0123456789');
    const inexactMatch = results.find((r) => r.product.asin === 'B0234567890');

    if (exactMatch && inexactMatch) {
      // Exact match should have higher score than partial match
      expect(exactMatch.searchResult.score).toBeGreaterThan(inexactMatch.searchResult.score);
    }
  });

  it('handles brand-only queries (generic "iphone")', () => {
    const dimensions = extractDimensions('iphone');
    expect(dimensions.screenSize).toBeUndefined();
    expect(queryHasDimensions('iphone')).toBe(false);

    const results = searchProducts('iphone', testProducts);
    const relevant = filterRelevantResults(results, false);

    // Generic query should still return the iPhone browse set.
    expect(relevant.length).toBeGreaterThan(0);
    const titles = relevant.map((r) => r.product.canonicalTitle);
    expect(
      titles.some((title) => /samsung|macbook|dell|playstation|dualsense|headset/i.test(title)),
      titles.join(' | ')
    ).toBe(false);
  });

  it('ranks core products ahead of accessories for generic product browsing', () => {
    const results = searchProducts('iphone', testProducts);
    const relevant = filterRelevantResults(results, false);
    const titles = relevant.map((r) => r.product.canonicalTitle);

    const firstAccessory = titles.findIndex((title) => /charger|case/i.test(title));
    const lastPhone = Math.max(
      titles.indexOf('iPhone 14 Pro Max (512GB, Gold)'),
      titles.indexOf('iPhone 15 Pro (256GB, Silver)')
    );

    if (firstAccessory >= 0) {
      expect(firstAccessory).toBeGreaterThan(lastPhone);
    } else {
      expect(lastPhone).toBeGreaterThanOrEqual(0);
    }
  });

  it('ranks accessories first when accessory intent is explicit', () => {
    const results = searchProducts('iphone charger', testProducts);
    const relevant = filterRelevantResults(results, false);

    expect(relevant[0].product.canonicalTitle).toBe('Anker iPhone Charger Fast Charge GAN 50W');
  });

  it('ranks a PS5 console ahead of accessories for bare "ps5" intent', () => {
    const results = searchProducts('ps5', testProducts);
    const relevant = filterRelevantResults(results, false);

    expect(relevant[0].product.canonicalTitle).toBe('Sony PlayStation 5 Console Slim Disc Edition');
  });

  it('keeps PS5 accessories competitive when the accessory is explicit', () => {
    const results = searchProducts('ps5 controller', testProducts);
    const relevant = filterRelevantResults(results, false);

    expect(relevant[0].product.canonicalTitle).toBe('Sony DualSense Wireless Controller for PlayStation 5');
  });

  it('does not surface unrelated products that only share a weak token', () => {
    const products: Product[] = [
      ...testProducts,
      {
        id: 'B0987654321',
        asin: 'B0987654321',
        canonicalTitle: 'Into Thin Air',
        canonicalImage: 'https://example.com/book.jpg',
        category: 'Electronics',
        prices: [{ marketplace: 'DE', basePrice: 12, totalPrice: 12, currency: '€', availabilityStatus: 'available', shippingPrice: null, deliveryEstimate: null, affiliateUrl: null, lastChecked: new Date() }],
      },
    ];

    const results = searchProducts('MacBook Air M4', products);
    const related = results.filter((r) => r.searchResult.isRelatedOnly && r.searchResult.score > 0);

    expect(related.map((r) => r.product.canonicalTitle)).not.toContain('Into Thin Air');
  });
});

describe('Search Scoring — Defensive guards (JAVASCRIPT-REACT-1)', () => {
  it('normalizeTitle returns [] for undefined', () => {
    expect(normalizeTitle(undefined)).toEqual([]);
  });

  it('normalizeTitle returns [] for null', () => {
    expect(normalizeTitle(null)).toEqual([]);
  });

  it('normalizeTitle returns [] for empty string', () => {
    expect(normalizeTitle('')).toEqual([]);
  });

  it('normalizeQuery returns [] for undefined', () => {
    expect(normalizeQuery(undefined)).toEqual([]);
  });

  it('extractDimensions returns {} for undefined', () => {
    expect(extractDimensions(undefined)).toEqual({});
  });

  it('searchProducts does not crash when a product has no canonicalTitle', () => {
    const malformed = [
      { canonicalTitle: undefined as unknown as string, brand: null, modelReference: null },
      { canonicalTitle: 'Sony WH-1000XM5', brand: 'Sony', modelReference: 'WH-1000XM5' },
    ];
    expect(() => searchProducts('headphones', malformed)).not.toThrow();
  });
});
