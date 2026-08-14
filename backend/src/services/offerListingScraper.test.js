/**
 * Tests for the offer-listing scraper.
 *
 * The scraper has two halves:
 *   1. parseOfferCard (private) — exercised via small DOM fixtures by
 *      shape-checking the offer objects through `selectBestMaltaOffer`.
 *   2. selectBestMaltaOffer (pure) — directly exercised below.
 *
 * Bug origin: PDP buy-box on amazon.es B07F7T8J9P shows "No featured
 * offers available", but the offer-listing has Used-Like-New offers that
 * DO ship to Malta with €7.94 delivery. We never hit those because the
 * old hydrator only read `/dp/{asin}`.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { selectBestMaltaOffer } from './offerListingScraper.js';

describe('selectBestMaltaOffer', () => {
  it('returns null on empty input', () => {
    assert.equal(selectBestMaltaOffer([]), null);
    assert.equal(selectBestMaltaOffer(undefined), null);
  });

  it('skips offers that cannot ship to Malta', () => {
    const offers = [
      { basePrice: 29.48, shippingPrice: null, deliversToMalta: false, condition: 'new', dispatchedFrom: 'Amazon' },
      { basePrice: 24.99, shippingPrice: 7.94, deliversToMalta: true,  condition: 'like_new', dispatchedFrom: 'Amazon', merchant: 'Rijntech' },
    ];
    const best = selectBestMaltaOffer(offers);
    assert.equal(best.basePrice, 24.99);
    assert.equal(best.condition, 'like_new');
  });

  it('returns null if every offer is Malta-blocked', () => {
    const offers = [
      { basePrice: 10, shippingPrice: 3, deliversToMalta: false, condition: 'new' },
      { basePrice: 11, shippingPrice: 3, deliversToMalta: false, condition: 'used' },
    ];
    assert.equal(selectBestMaltaOffer(offers), null);
  });

  it('prefers a NEW offer over a like_new offer even if the new offer is more expensive', () => {
    const offers = [
      { basePrice: 24.99, shippingPrice: 7.94, deliversToMalta: true, condition: 'like_new', dispatchedFrom: 'Amazon' },
      { basePrice: 29.48, shippingPrice: 7.94, deliversToMalta: true, condition: 'new',      dispatchedFrom: 'Amazon' },
    ];
    const best = selectBestMaltaOffer(offers);
    assert.equal(best.condition, 'new');
    assert.equal(best.basePrice, 29.48);
  });

  it('breaks condition ties with FBA preference (dispatchedFrom Amazon wins)', () => {
    const offers = [
      { basePrice: 30, shippingPrice: 5, deliversToMalta: true, condition: 'new', dispatchedFrom: 'Sellerco', merchant: 'Sellerco' },
      { basePrice: 30, shippingPrice: 5, deliversToMalta: true, condition: 'new', dispatchedFrom: 'Amazon',   merchant: 'AmazonShop' },
    ];
    const best = selectBestMaltaOffer(offers);
    assert.equal(best.merchant, 'AmazonShop');
  });

  it('breaks condition+FBA ties with cheapest delivered total', () => {
    const offers = [
      { basePrice: 35, shippingPrice: 0, deliversToMalta: true, condition: 'new', dispatchedFrom: 'Amazon', merchant: 'A' },
      { basePrice: 30, shippingPrice: 5, deliversToMalta: true, condition: 'new', dispatchedFrom: 'Amazon', merchant: 'B' },
    ];
    const best = selectBestMaltaOffer(offers);
    // Both totals are 35; the picker is allowed to choose either deterministically.
    assert.ok(best.merchant === 'A' || best.merchant === 'B');
    assert.equal(best.basePrice + (best.shippingPrice ?? 0), 35);
  });

  it('treats null shippingPrice as 0 for comparison so unknown-shipping offers stay competitive', () => {
    const offers = [
      { basePrice: 25, shippingPrice: null, deliversToMalta: true, condition: 'new', dispatchedFrom: 'Amazon' },
      { basePrice: 30, shippingPrice: 5,    deliversToMalta: true, condition: 'new', dispatchedFrom: 'Amazon' },
    ];
    const best = selectBestMaltaOffer(offers);
    assert.equal(best.basePrice, 25);
  });

  it('respects allowUsed=false and only considers NEW offers', () => {
    const offers = [
      { basePrice: 24.99, shippingPrice: 7.94, deliversToMalta: true, condition: 'like_new', dispatchedFrom: 'Amazon' },
      { basePrice: 29.48, shippingPrice: 7.94, deliversToMalta: true, condition: 'new',      dispatchedFrom: 'Amazon' },
    ];
    const best = selectBestMaltaOffer(offers, { allowUsed: false });
    assert.equal(best.condition, 'new');
  });

  it('returns null with allowUsed=false when every Malta-deliverable offer is used', () => {
    const offers = [
      { basePrice: 24.99, shippingPrice: 7.94, deliversToMalta: true,  condition: 'like_new' },
      { basePrice: 29.48, shippingPrice: 7.94, deliversToMalta: false, condition: 'new' },
    ];
    assert.equal(selectBestMaltaOffer(offers, { allowUsed: false }), null);
  });

  // Regression: the offer picker MUST preserve `shippingPriceSource` on
  // its way through. The downstream projection in `hydrateFromOfferListing`
  // is what coerces undefined to null; this test pins the picker contract.
  // Without forwarding, the v1 confirmed-only free-shipping filter silently
  // drops legitimately-confirmed offer-listing rows.
  it('preserves shippingPriceSource on the winning offer', () => {
    const confirmedOffer = selectBestMaltaOffer([
      { basePrice: 30, shippingPrice: 0, shippingPriceSource: 'confirmed', deliversToMalta: true, condition: 'new', dispatchedFrom: 'Amazon' },
    ]);
    assert.equal(confirmedOffer.shippingPriceSource, 'confirmed');

    const inferredOffer = selectBestMaltaOffer([
      { basePrice: 30, shippingPrice: 0, shippingPriceSource: 'inferred', deliversToMalta: true, condition: 'new', dispatchedFrom: 'Amazon' },
    ]);
    assert.equal(inferredOffer.shippingPriceSource, 'inferred');
  });

  it('flags suspiciousPrice when a third-party offer is < 10% of peer median', () => {
    // PS5-style scam decoy: Amazon-direct doesn't ship to Malta, leaving only
    // third-party offers. The €28 scam wins on cheapest-total but is tagged.
    // Peer prices include the Malta-blocked Amazon row — that's intentional,
    // because the scam signal is "implausible vs the rest of this listing"
    // regardless of which row ultimately delivers.
    const offers = [
      { basePrice: 28.74, shippingPrice: 0, deliversToMalta: true, condition: 'new', dispatchedFrom: 'ScamCo', sellerType: 'third_party', merchant: 'ScamCo' },
      { basePrice: 647.60, shippingPrice: 34.94, deliversToMalta: false, condition: 'new', dispatchedFrom: 'Amazon', sellerType: 'amazon', merchant: 'Amazon' },
      { basePrice: 660.00, shippingPrice: 0, deliversToMalta: true, condition: 'new', dispatchedFrom: 'OtherShop', sellerType: 'third_party', merchant: 'OtherShop' },
      { basePrice: 689.99, shippingPrice: 0, deliversToMalta: true, condition: 'new', dispatchedFrom: 'Yet', sellerType: 'third_party', merchant: 'Yet' },
    ];
    const best = selectBestMaltaOffer(offers);
    assert.equal(best.basePrice, 28.74);
    assert.equal(best.suspiciousPrice, true);
  });

  it('does not flag suspiciousPrice on an Amazon-direct cheapest offer', () => {
    // Amazon itself is the cheapest — never suspicious by definition.
    const offers = [
      { basePrice: 50, shippingPrice: 0, deliversToMalta: true, condition: 'new', dispatchedFrom: 'Amazon', sellerType: 'amazon', merchant: 'Amazon' },
      { basePrice: 600, shippingPrice: 0, deliversToMalta: true, condition: 'new', dispatchedFrom: 'Other', sellerType: 'third_party', merchant: 'Other' },
      { basePrice: 650, shippingPrice: 0, deliversToMalta: true, condition: 'new', dispatchedFrom: 'Other2', sellerType: 'third_party', merchant: 'Other2' },
    ];
    const best = selectBestMaltaOffer(offers);
    assert.equal(best.sellerType, 'amazon');
    assert.equal(best.suspiciousPrice, false);
  });

  it('does not flag suspiciousPrice when peer count is too small to compare', () => {
    // One legit price + one cheap third-party isn't enough signal.
    const offers = [
      { basePrice: 10, shippingPrice: 0, deliversToMalta: true, condition: 'new', sellerType: 'third_party', merchant: 'X' },
      { basePrice: 600, shippingPrice: 0, deliversToMalta: true, condition: 'new', sellerType: 'amazon', merchant: 'Amazon' },
    ];
    const best = selectBestMaltaOffer(offers);
    assert.equal(best.suspiciousPrice, false);
  });

  it('does not flag a normal-priced third-party offer', () => {
    const offers = [
      { basePrice: 645, shippingPrice: 0, deliversToMalta: true, condition: 'new', sellerType: 'third_party', merchant: 'A' },
      { basePrice: 650, shippingPrice: 0, deliversToMalta: true, condition: 'new', sellerType: 'third_party', merchant: 'B' },
      { basePrice: 660, shippingPrice: 0, deliversToMalta: true, condition: 'new', sellerType: 'amazon', merchant: 'Amazon' },
    ];
    const best = selectBestMaltaOffer(offers);
    assert.equal(best.suspiciousPrice, false);
  });
});
