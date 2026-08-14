/**
 * Binding admissibility contract for `mapHydratorResultToSnapshot`.
 *
 * Guards INV-HYDRATION-002 + the offerSnapshotStore enum:
 *   availability ∈ { AVAILABLE, OUT_OF_STOCK, UNKNOWN }
 *   deliveryStatus carries the CAPTCHA / UNDELIVERABLE / FAILED meaning,
 *   not the availability axis.
 *
 * Regression: before v1 release closure, three branches emitted
 *   availability: 'UNAVAILABLE'
 * which is not in VALID_AVAILABILITY and rejected the live snapshot write
 * during Phase 3 of the v1 release closure.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { mapHydratorResultToSnapshot } from './delivery-hydrate-bindings.js';
import {
  VALID_AVAILABILITY,
  VALID_DELIVERY_STATUS,
  VALID_CONFIDENCE,
  VALID_SOURCE_METHOD,
} from '../services/offerSnapshotStore.js';

const ctx = {
  asin: 'B09V3KXJPB',
  marketplaceDomain: 'amazon.de',
  marketplaceCode: 'DE',
};

function assertAdmissible(snapshot) {
  assert.ok(
    VALID_AVAILABILITY.includes(snapshot.availability),
    `availability=${snapshot.availability} not in VALID_AVAILABILITY`,
  );
  assert.ok(
    VALID_DELIVERY_STATUS.includes(snapshot.deliveryStatus),
    `deliveryStatus=${snapshot.deliveryStatus} not in VALID_DELIVERY_STATUS`,
  );
  assert.ok(
    VALID_CONFIDENCE.includes(snapshot.confidence),
    `confidence=${snapshot.confidence} not in VALID_CONFIDENCE`,
  );
  assert.ok(
    VALID_SOURCE_METHOD.includes(snapshot.sourceMethod),
    `sourceMethod=${snapshot.sourceMethod} not in VALID_SOURCE_METHOD`,
  );
}

describe('mapHydratorResultToSnapshot — admissibility contract', () => {
  it('null hydrator result (CAPTCHA/WAF/parser miss) emits admissible enums', () => {
    const snap = mapHydratorResultToSnapshot(null, ctx);
    assertAdmissible(snap);
    assert.equal(snap.availability, 'UNKNOWN');
    assert.equal(snap.deliveryStatus, 'FAILED');
    assert.equal(snap.confidence, 'CAPTCHA_OR_BLOCKED');
    assert.equal(snap.failureReason, 'HYDRATOR_RETURNED_NULL');
  });

  it('Malta-undeliverable result emits admissible enums', () => {
    const snap = mapHydratorResultToSnapshot(
      {
        basePrice: 100,
        shippingPrice: null,
        totalPrice: null,
        currency: 'EUR',
        availabilityStatus: 'no_malta_shipping',
        verificationTier: 'confirmed',
        deliveryEstimate: null,
        source: 'product-page',
      },
      ctx,
    );
    assertAdmissible(snap);
    assert.equal(snap.availability, 'UNKNOWN');
    assert.equal(snap.deliveryStatus, 'UNAVAILABLE');
    assert.equal(snap.confidence, 'DELIVERY_NOT_AVAILABLE_TO_MALTA');
  });

  it('unrecognized hydrator shape emits admissible enums', () => {
    const snap = mapHydratorResultToSnapshot(
      { totallyUnexpected: true },
      ctx,
    );
    assertAdmissible(snap);
    assert.equal(snap.availability, 'UNKNOWN');
    assert.equal(snap.deliveryStatus, 'FAILED');
    assert.equal(snap.confidence, 'UNKNOWN');
    assert.equal(snap.failureReason, 'UNRECOGNIZED_HYDRATOR_SHAPE');
  });

  it('CAPTCHA_OR_BLOCKED never emits availability=UNAVAILABLE (regression)', () => {
    const snap = mapHydratorResultToSnapshot(null, ctx);
    assert.notEqual(snap.availability, 'UNAVAILABLE');
  });

  it('truth lives in deliveryStatus + confidence, not availability axis', () => {
    const undeliverable = mapHydratorResultToSnapshot(
      {
        availabilityStatus: 'hard_unavailable',
        verificationTier: 'confirmed',
      },
      ctx,
    );
    assert.equal(undeliverable.availability, 'UNKNOWN');
    assert.equal(undeliverable.deliveryStatus, 'UNAVAILABLE');
    assert.equal(undeliverable.confidence, 'DELIVERY_NOT_AVAILABLE_TO_MALTA');
  });
});
