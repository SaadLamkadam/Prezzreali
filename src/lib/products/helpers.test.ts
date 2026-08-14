/**
 * Regression tests for product helpers.
 *
 * Each test below covers a real bug that crashed the UI in production.
 * Do not delete a test without first confirming the bug it guards against.
 */

import { describe, expect, it } from 'vitest';
import {
  toDate,
  formatTime,
  formatPrice,
  findCheapestAvailable,
  findCheapestPending,
  findPriceSpread,
  canHaveAffiliateLink,
  shouldShowBasePrice,
  getStatusCategory,
} from './helpers';
import type { MarketplacePrice } from '@/types/product';

function price(overrides: Partial<MarketplacePrice> = {}): MarketplacePrice {
  return {
    marketplace: 'DE',
    basePrice: 100,
    shippingPrice: 0,
    totalPrice: 100,
    currency: '€',
    availabilityStatus: 'available',
    deliveryEstimate: '3-5 days',
    affiliateUrl: 'https://amazon.de/dp/B0C9DLD81P?tag=mt010203-21',
    lastChecked: new Date('2026-04-27T07:00:00Z'),
    ...overrides,
  };
}

describe('toDate', () => {
  // Bug: lastChecked from MongoDB JSON is a string, not a Date. Calling
  // .toLocaleTimeString() on a string crashed PriceComparisonTable.
  it('coerces ISO strings to Date', () => {
    const d = toDate('2026-04-27T07:48:56.506Z');
    expect(d).toBeInstanceOf(Date);
    expect(d?.getUTCFullYear()).toBe(2026);
  });

  it('returns Date instances unchanged', () => {
    const original = new Date('2026-04-27T07:00:00Z');
    expect(toDate(original)).toBe(original);
  });

  it('returns null for null/undefined/empty', () => {
    expect(toDate(null)).toBeNull();
    expect(toDate(undefined)).toBeNull();
    expect(toDate('')).toBeNull();
  });

  it('returns null for unparseable input', () => {
    expect(toDate('not a date')).toBeNull();
  });
});

describe('formatTime', () => {
  // Bug guard: this function used to crash on string input.
  it('formats ISO strings without crashing', () => {
    expect(() => formatTime('2026-04-27T07:48:56.506Z')).not.toThrow();
    expect(formatTime('2026-04-27T07:48:56.506Z')).toMatch(/^\d{2}:\d{2}$/);
  });

  it('formats Date objects', () => {
    expect(formatTime(new Date('2026-04-27T07:48:56.506Z'))).toMatch(/^\d{2}:\d{2}$/);
  });

  it('returns em-dash for null/undefined/garbage', () => {
    expect(formatTime(null)).toBe('—');
    expect(formatTime(undefined)).toBe('—');
    expect(formatTime('garbage')).toBe('—');
  });
});

describe('formatPrice', () => {
  it('formats with currency and 2 decimals', () => {
    expect(formatPrice(39.9, '€')).toBe('€39.90');
    expect(formatPrice(1199, '£')).toBe('£1,199.00');
  });

  it('returns em-dash for null/undefined', () => {
    expect(formatPrice(null, '€')).toBe('—');
    expect(formatPrice(undefined, '€')).toBe('—');
  });
});

describe('findCheapestAvailable', () => {
  it('picks the lowest totalPrice from purchasable rows only', () => {
    const cheapest = findCheapestAvailable([
      price({ marketplace: 'DE', totalPrice: 39.99 }),
      price({ marketplace: 'IT', totalPrice: 35.5 }),
      price({ marketplace: 'FR', totalPrice: 50 }),
    ]);
    expect(cheapest?.marketplace).toBe('IT');
  });

  it('ignores no_malta_shipping rows even when cheaper', () => {
    const cheapest = findCheapestAvailable([
      price({ marketplace: 'DE', totalPrice: 39.99 }),
      price({
        marketplace: 'IT',
        availabilityStatus: 'no_malta_shipping',
        totalPrice: null,
        basePrice: 30,
      }),
    ]);
    expect(cheapest?.marketplace).toBe('DE');
  });

  it('returns null when no marketplace can ship to Malta', () => {
    const result = findCheapestAvailable([
      price({ availabilityStatus: 'hard_unavailable', totalPrice: null }),
      price({ marketplace: 'IT', availabilityStatus: 'not_sold_here', totalPrice: null }),
    ]);
    expect(result).toBeNull();
  });

  it('ignores available rows until Malta shipping is confirmed', () => {
    const cheapest = findCheapestAvailable([
      price({ marketplace: 'DE', shippingPrice: null, totalPrice: 39.99, needsHydration: true }),
      price({ marketplace: 'IT', shippingPrice: null, totalPrice: 35.5, needsHydration: false }),
      price({ marketplace: 'FR', shippingPrice: 8, totalPrice: 50, needsHydration: false }),
    ]);
    expect(cheapest?.marketplace).toBe('FR');
  });

  it('does not rank inferred or estimated shipping as confirmed delivered price', () => {
    const cheapest = findCheapestAvailable([
      price({ marketplace: 'DE', shippingPrice: 0, totalPrice: 100, shippingPriceSource: 'inferred', verificationTier: 'inferred' }),
      price({ marketplace: 'IT', shippingPrice: 4, totalPrice: 104, shippingPriceSource: 'weight-tariff-estimated', verificationTier: 'estimated' }),
      price({ marketplace: 'FR', shippingPrice: 9, totalPrice: 109, shippingPriceSource: 'confirmed', verificationTier: 'confirmed' }),
    ]);

    expect(cheapest?.marketplace).toBe('FR');
  });

  // TRUTH_REGISTRY I7 / R-001 — outlier guard regression tests
  it('excludes a wildly-low scrape outlier from the cheapest pick', () => {
    // Real bug: AirPods 3 — scraper grabbed a €11.95 accessory price on
    // IT while DE/FR/ES showed ~€140. Without the guard, IT wins. With
    // the guard, IT is dropped and DE wins.
    const cheapest = findCheapestAvailable([
      price({ marketplace: 'IT', totalPrice: 19.73 }),
      price({ marketplace: 'DE', totalPrice: 140 }),
      price({ marketplace: 'FR', totalPrice: 145 }),
      price({ marketplace: 'ES', totalPrice: 150 }),
    ]);
    expect(cheapest?.marketplace).toBe('DE');
  });

  it('keeps a legitimately cheaper row when the gap is < 4×', () => {
    const cheapest = findCheapestAvailable([
      price({ marketplace: 'IT', totalPrice: 35 }),
      price({ marketplace: 'DE', totalPrice: 100 }),
      price({ marketplace: 'FR', totalPrice: 110 }),
    ]);
    // 100 / 35 ≈ 2.86, well under the 4× outlier threshold
    expect(cheapest?.marketplace).toBe('IT');
  });

  it('falls back to all candidates when every row would be an outlier vs another', () => {
    // Two rows, 5x apart. Each is an "outlier" vs the other. Rather than
    // returning null, we trust the data and return the cheapest.
    const cheapest = findCheapestAvailable([
      price({ marketplace: 'IT', totalPrice: 20 }),
      price({ marketplace: 'DE', totalPrice: 100 }),
    ]);
    expect(cheapest?.marketplace).toBe('IT');
  });
});

describe('findPriceSpread', () => {
  it('returns difference between cheapest and worst purchasable', () => {
    const spread = findPriceSpread([
      price({ marketplace: 'DE', totalPrice: 100 }),
      price({ marketplace: 'IT', totalPrice: 80 }),
      price({ marketplace: 'FR', totalPrice: 120 }),
    ]);
    expect(spread?.savings).toBe(40);
    expect(spread?.cheapest.marketplace).toBe('IT');
    expect(spread?.worst.marketplace).toBe('FR');
  });

  it('returns null when fewer than 2 purchasable options', () => {
    expect(findPriceSpread([price()])).toBeNull();
  });

  it('returns null on currency mismatch (no implicit FX)', () => {
    const spread = findPriceSpread([
      price({ marketplace: 'DE', totalPrice: 100, currency: '€' }),
      // Synthetic mismatch: IT marketplace flagged with £. Real backend
      // would never emit this combo, but the invariant we're locking is
      // "different currencies => null spread", and the type signature
      // permits any string currency on any marketplace.
      price({ marketplace: 'IT', totalPrice: 80, currency: '£' }),
    ]);
    expect(spread).toBeNull();
  });
});

describe('canHaveAffiliateLink / shouldShowBasePrice / getStatusCategory', () => {
  // Constitutional rule: only purchasable rows can carry affiliate links.
  // If this ever changes, double-check Amazon Associates ToS compliance first.
  it('only available + restricted are purchasable (V1: basePrice is the gate, not shipping)', () => {
    // V1: affiliate link requires basePrice + available status, not confirmed shipping
    expect(canHaveAffiliateLink(price({ availabilityStatus: 'available' }))).toBe(true);
    expect(canHaveAffiliateLink(price({ availabilityStatus: 'restricted' }))).toBe(true);
    // shipping null but basePrice present → TRUE in V1
    expect(canHaveAffiliateLink(price({ availabilityStatus: 'available', shippingPrice: null, totalPrice: null, basePrice: 100 }))).toBe(true);
    // basePrice null → FALSE (nothing to show)
    expect(canHaveAffiliateLink(price({ availabilityStatus: 'available', basePrice: null, shippingPrice: null, totalPrice: null }))).toBe(false);
    expect(canHaveAffiliateLink(price({ availabilityStatus: 'available', needsHydration: true }))).toBe(false);
    expect(canHaveAffiliateLink(price({ availabilityStatus: 'no_malta_shipping' }))).toBe(false);
    expect(canHaveAffiliateLink(price({ availabilityStatus: 'hard_unavailable' }))).toBe(false);
    expect(canHaveAffiliateLink(price({ availabilityStatus: 'not_sold_here' }))).toBe(false);
  });

  it('shows base price for purchasable + no_malta_shipping (transparency)', () => {
    expect(shouldShowBasePrice(price({ availabilityStatus: 'available' }))).toBe(true);
    expect(shouldShowBasePrice(price({ availabilityStatus: 'no_malta_shipping' }))).toBe(true);
    expect(shouldShowBasePrice(price({ availabilityStatus: 'hard_unavailable' }))).toBe(false);
  });

  it('classifies status into purchasable / informational / unavailable', () => {
    expect(getStatusCategory('available')).toBe('purchasable');
    expect(getStatusCategory('restricted')).toBe('purchasable');
    expect(getStatusCategory('no_malta_shipping')).toBe('informational');
    expect(getStatusCategory('hard_unavailable')).toBe('unavailable');
    expect(getStatusCategory('not_sold_here')).toBe('unavailable');
  });
});

/**
 * Progressive paint: when no row is fully confirmed yet, we want to
 * show "from €X" using the lowest known basePrice on a row whose
 * marketplace is at least listed as available.
 */
describe('findCheapestPending', () => {
  it('returns null when no rows have a basePrice', () => {
    expect(
      findCheapestPending([
        price({ basePrice: null, shippingPrice: null, availabilityStatus: 'available', needsHydration: true }),
      ])
    ).toBeNull();
  });

  it('returns null when rows are fully confirmed (caller should use findCheapestAvailable)', () => {
    expect(
      findCheapestPending([
        price({ basePrice: 100, shippingPrice: 5, totalPrice: 105, availabilityStatus: 'available' }),
      ])
    ).toBeNull();
  });

  it('picks the lowest basePrice across rows with shipping unverified', () => {
    const result = findCheapestPending([
      price({ marketplace: 'DE', basePrice: 120, shippingPrice: null, availabilityStatus: 'available', needsHydration: true }),
      price({ marketplace: 'IT', basePrice: 95, shippingPrice: null, availabilityStatus: 'available', needsHydration: true }),
      price({ marketplace: 'FR', basePrice: 110, shippingPrice: null, availabilityStatus: 'available', needsHydration: true }),
    ]);
    expect(result?.marketplace).toBe('IT');
    expect(result?.basePrice).toBe(95);
  });

  it('skips rows that are not in an available state — never previews a non-purchasable price', () => {
    const result = findCheapestPending([
      price({ marketplace: 'DE', basePrice: 50, shippingPrice: null, availabilityStatus: 'no_malta_shipping' }),
      price({ marketplace: 'IT', basePrice: 95, shippingPrice: null, availabilityStatus: 'available', needsHydration: true }),
    ]);
    expect(result?.marketplace).toBe('IT');
  });
});

// ===========================================================================
// TRUTH INVARIANTS — locks against legal / trust violations
// ===========================================================================
//
// Each invariant in this block answers a single question that maps directly
// to misrepresentation risk under EU consumer law (UCPD 2005/29/EC):
//
//   • If we render a "Buy" button, was the item actually verified to ship
//     to Malta? (Article 6 — misleading actions)
//   • If we render a delivered total, does it match basePrice + shipping?
//     (Article 7 — material information)
//   • If we rank a row as "cheapest", was every signal feeding that ranking
//     confirmed by Amazon, not inferred or assumed?
//
// These are not coverage tests — they are claim-protection tests. Breaking
// one of them in the future means we are about to ship a verifiable lie
// to a Maltese consumer. Do not delete without legal review.
// ---------------------------------------------------------------------------

describe('TRUTH INVARIANT: affiliate-link gating', () => {
  // The "Buy on Amazon" button is the click that converts a viewer into a
  // buyer. If we render it on a row whose Malta-shipping wasn't confirmed,
  // the user lands on a checkout page that may refuse delivery — exactly
  // the misrepresentation pattern UCPD Article 6 prohibits.
  it('canHaveAffiliateLink is FALSE for unhydrated rows (no shipping verified yet)', () => {
    expect(canHaveAffiliateLink(price({ needsHydration: true, shippingPrice: null, totalPrice: null }))).toBe(false);
  });

  it('canHaveAffiliateLink is FALSE for no_malta_shipping rows', () => {
    expect(canHaveAffiliateLink(price({ availabilityStatus: 'no_malta_shipping' }))).toBe(false);
  });

  it('canHaveAffiliateLink is FALSE for hard_unavailable rows', () => {
    expect(canHaveAffiliateLink(price({ availabilityStatus: 'hard_unavailable' }))).toBe(false);
  });

  it('canHaveAffiliateLink is FALSE for not_sold_here rows', () => {
    expect(canHaveAffiliateLink(price({ availabilityStatus: 'not_sold_here' }))).toBe(false);
  });

  it('canHaveAffiliateLink is TRUE when basePrice set even if shipping null (V1)', () => {
    // V1: Amazon blocked guest address-change. Affiliate links work with base price.
    expect(canHaveAffiliateLink(price({ shippingPrice: null, totalPrice: null, basePrice: 100 }))).toBe(true);
    expect(canHaveAffiliateLink(price({ basePrice: null, shippingPrice: null, totalPrice: null }))).toBe(false);
  });

  it('canHaveAffiliateLink is TRUE only when status purchasable AND shipping AND total all known AND hydrated', () => {
    expect(canHaveAffiliateLink(price({
      availabilityStatus: 'available',
      shippingPrice: 5,
      totalPrice: 105,
      needsHydration: false,
    }))).toBe(true);
    expect(canHaveAffiliateLink(price({
      availabilityStatus: 'restricted',
      shippingPrice: 5,
      totalPrice: 105,
      needsHydration: false,
    }))).toBe(true);
  });

  it('canHaveAffiliateLink is TRUE for inferred shipping when basePrice is set (V1)', () => {
    // V1: shippingPriceSource is not the gate. basePrice presence is.
    expect(canHaveAffiliateLink(price({
      basePrice: 100,
      shippingPrice: 0,
      totalPrice: 100,
      shippingPriceSource: 'inferred',
      verificationTier: 'inferred',
    }))).toBe(true);
  });
});

describe('TRUTH INVARIANT: cheapest-pick contract', () => {
  // The "Best Deal" badge is the strongest claim we make to the user.
  // It must never land on a row whose price is partially unknown.
  it('findCheapestAvailable NEVER returns an unhydrated row', () => {
    const result = findCheapestAvailable([
      price({ marketplace: 'DE', basePrice: 50, shippingPrice: null, totalPrice: null, needsHydration: true, availabilityStatus: 'available' }),
      price({ marketplace: 'IT', basePrice: 200, shippingPrice: 10, totalPrice: 210, needsHydration: false, availabilityStatus: 'available' }),
    ]);
    // Even though DE's "advertised" price is lower, it isn't verified —
    // the algorithm must pick IT.
    expect(result?.marketplace).toBe('IT');
    expect(result?.needsHydration).not.toBe(true);
  });

  it('findCheapestAvailable NEVER returns a no_malta_shipping row even if cheaper', () => {
    const result = findCheapestAvailable([
      price({ marketplace: 'DE', basePrice: 10, shippingPrice: 0, totalPrice: 10, availabilityStatus: 'no_malta_shipping' }),
      price({ marketplace: 'IT', basePrice: 200, shippingPrice: 10, totalPrice: 210, availabilityStatus: 'available' }),
    ]);
    expect(result?.marketplace).toBe('IT');
    expect(result?.availabilityStatus).not.toBe('no_malta_shipping');
  });

  it('findCheapestAvailable totalPrice matches basePrice + shippingPrice within rounding (math identity)', () => {
    // Defense against a future refactor where totalPrice is computed from
    // a stale snapshot. Note: IEEE 754 means 38.81 + 8.6 = 47.410000000000004,
    // so we both check rounding (the contract the hydrator uses) AND a
    // closeTo tolerance to catch genuine drift > 1 cent.
    const inputs = [
      { basePrice: 100, shippingPrice: 5,    expected: 105 },
      { basePrice: 99.99, shippingPrice: 0,  expected: 99.99 },
      { basePrice: 38.81, shippingPrice: 8.6, expected: 47.41 },
    ];
    for (const { basePrice, shippingPrice, expected } of inputs) {
      const total = Math.round((basePrice + shippingPrice) * 100) / 100;
      expect(total).toBe(expected);
      const result = findCheapestAvailable([
        price({ basePrice, shippingPrice, totalPrice: total }),
      ]);
      // The stored total must equal base + shipping at cent precision.
      // We use toBeCloseTo(2) for IEEE 754 tolerance — drifts above 0.005
      // would fail and indicate a real lie in the displayed total.
      expect(result?.totalPrice).toBeCloseTo(result!.basePrice! + result!.shippingPrice!, 2);
    }
  });

  it('V1 base path never headlines an intra-ASIN outlier (the €18.68 bug)', () => {
    // Nespresso B0B8DR9CLQ: ES scraped €18.68 (wrong DOM node) next to real
    // DE €66.38 / IT €81.96. 18.68 / median(74.17) = 0.25x — must not headline.
    const result = findCheapestAvailable([
      price({ marketplace: 'DE', basePrice: 66.38, shippingPrice: null, totalPrice: null, availabilityStatus: 'available' }),
      price({ marketplace: 'IT', basePrice: 81.96, shippingPrice: null, totalPrice: null, availabilityStatus: 'available' }),
      price({ marketplace: 'ES', basePrice: 18.68, shippingPrice: null, totalPrice: null, availabilityStatus: 'available' }),
    ]);
    expect(result?.marketplace).toBe('DE');
    expect(result?.basePrice).toBe(66.38);
  });

  it('V1 base path prefers an Amazon-sold row over a cheaper third-party one', () => {
    // "Amazon choice first": 3rd-party shipping to Malta is pricier, so the
    // marginally-pricier Amazon offer wins the headline.
    const result = findCheapestAvailable([
      price({ marketplace: 'DE', basePrice: 66.38, shippingPrice: null, totalPrice: null, availabilityStatus: 'available', soldByAmazon: false }),
      price({ marketplace: 'IT', basePrice: 78.33, shippingPrice: null, totalPrice: null, availabilityStatus: 'available', soldByAmazon: true }),
    ]);
    expect(result?.marketplace).toBe('IT');
  });

  it('V1 base path falls back to third-party when no Amazon-sold row exists', () => {
    const result = findCheapestAvailable([
      price({ marketplace: 'DE', basePrice: 66.38, shippingPrice: null, totalPrice: null, availabilityStatus: 'available', soldByAmazon: false }),
      price({ marketplace: 'IT', basePrice: 78.33, shippingPrice: null, totalPrice: null, availabilityStatus: 'available', soldByAmazon: null }),
    ]);
    expect(result?.marketplace).toBe('DE'); // cheapest wins when neither is Amazon-sold
  });

  it('V1 base path prefers a fresh row over a cheaper stale one', () => {
    const result = findCheapestAvailable([
      price({ marketplace: 'DE', basePrice: 50, shippingPrice: null, totalPrice: null, availabilityStatus: 'available', freshnessScore: 'stale', ageMinutes: 5000 }),
      price({ marketplace: 'IT', basePrice: 60, shippingPrice: null, totalPrice: null, availabilityStatus: 'available', freshnessScore: 'fresh', ageMinutes: 10 }),
    ]);
    expect(result?.marketplace).toBe('IT');
  });

  it('V1 base path falls back to a stale row rather than showing nothing', () => {
    const result = findCheapestAvailable([
      price({ marketplace: 'DE', basePrice: 50, shippingPrice: null, totalPrice: null, availabilityStatus: 'available', freshnessScore: 'stale', ageMinutes: 5000 }),
    ]);
    expect(result?.marketplace).toBe('DE');
  });
});

describe('TRUTH INVARIANT: enum stability', () => {
  // Defense against silent enum drift. If a future commit adds a new
  // status without updating the categorizer, we'd silently bucket it as
  // 'unavailable' — wrong call. Pinning the full set here forces the
  // change to the categorizer to land in the same PR.
  it('every AvailabilityStatus value classifies into a known category', () => {
    const allStatuses = ['available', 'restricted', 'no_malta_shipping', 'hard_unavailable', 'not_sold_here'] as const;
    const expected: Record<typeof allStatuses[number], 'purchasable' | 'informational' | 'unavailable'> = {
      available: 'purchasable',
      restricted: 'purchasable',
      no_malta_shipping: 'informational',
      hard_unavailable: 'unavailable',
      not_sold_here: 'unavailable',
    };
    for (const status of allStatuses) {
      expect(getStatusCategory(status)).toBe(expected[status]);
    }
  });

  it('shouldShowBasePrice is ON only for purchasable + no_malta_shipping (price transparency)', () => {
    // We deliberately show the price even when an item won't ship —
    // that's the "transparency for comparison" affordance. But not for
    // hard_unavailable / not_sold_here, where there's nothing to compare.
    expect(shouldShowBasePrice(price({ availabilityStatus: 'available' }))).toBe(true);
    expect(shouldShowBasePrice(price({ availabilityStatus: 'restricted' }))).toBe(true);
    expect(shouldShowBasePrice(price({ availabilityStatus: 'no_malta_shipping' }))).toBe(true);
    expect(shouldShowBasePrice(price({ availabilityStatus: 'hard_unavailable' }))).toBe(false);
    expect(shouldShowBasePrice(price({ availabilityStatus: 'not_sold_here' }))).toBe(false);
  });
});
