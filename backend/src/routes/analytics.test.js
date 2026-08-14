/**
 * Tests for the click_verification shape helper.
 *
 * The /api/analytics POST handler accepts arbitrary events; this helper
 * pulls the click_verify subset into a strict shape that downstream
 * (click_verifications collection + resolveShippingFromClickVerifications)
 * can rely on. Bad payloads must be rejected silently so a malformed
 * client request never poisons the user-witnessed-price ground truth.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { shapeClickVerification } from './analytics.js';

describe('shapeClickVerification', () => {
  it('shapes a well-formed top-level click_verify body', () => {
    const out = shapeClickVerification({
      type: 'click_verify',
      asin: 'B0FKNNRJW2',
      marketplace: 'DE',
      displayedTotal: 79.97,
      displayedBasePrice: 75.55,
      sessionId: 'sess-1',
    });
    assert.ok(out);
    assert.equal(out.asin, 'B0FKNNRJW2');
    assert.equal(out.marketplace, 'DE');
    assert.equal(out.displayedTotal, 79.97);
    assert.equal(out.displayedBasePrice, 75.55);
    assert.equal(out.sessionId, 'sess-1');
    assert.ok(out.observedAt instanceof Date);
  });

  it('also accepts fields nested under data (matches existing analytics shape)', () => {
    const out = shapeClickVerification({
      type: 'click_verify',
      sessionId: 'sess-2',
      data: { asin: 'B0CHX1W1XY', marketplace: 'it', displayedTotal: 12.34 },
    });
    assert.ok(out);
    assert.equal(out.marketplace, 'IT', 'marketplace is upper-cased');
    assert.equal(out.displayedTotal, 12.34);
  });

  it('returns null when type is not click_verify', () => {
    assert.equal(
      shapeClickVerification({ type: 'discovery_search', asin: 'B0FKNNRJW2', marketplace: 'DE', displayedTotal: 1 }),
      null,
    );
  });

  it('returns null when ASIN is malformed', () => {
    assert.equal(
      shapeClickVerification({ type: 'click_verify', asin: 'NOPE', marketplace: 'DE', displayedTotal: 1 }),
      null,
    );
  });

  it('returns null when marketplace is outside DE/IT/FR/ES', () => {
    assert.equal(
      shapeClickVerification({ type: 'click_verify', asin: 'B0FKNNRJW2', marketplace: 'UK', displayedTotal: 1 }),
      null,
    );
  });

  it('returns null when neither displayedTotal nor displayedBasePrice is a finite number', () => {
    assert.equal(
      shapeClickVerification({ type: 'click_verify', asin: 'B0FKNNRJW2', marketplace: 'DE' }),
      null,
    );
    assert.equal(
      shapeClickVerification({ type: 'click_verify', asin: 'B0FKNNRJW2', marketplace: 'DE', displayedTotal: 'abc' }),
      null,
    );
    assert.equal(
      shapeClickVerification({ type: 'click_verify', asin: 'B0FKNNRJW2', marketplace: 'DE', displayedTotal: Infinity }),
      null,
    );
  });

  it('accepts displayedBasePrice alone when displayedTotal is missing', () => {
    const out = shapeClickVerification({
      type: 'click_verify',
      asin: 'B0FKNNRJW2',
      marketplace: 'DE',
      displayedBasePrice: 74.92,
    });
    assert.ok(out);
    assert.equal(out.displayedBasePrice, 74.92);
    assert.equal(out.displayedTotal, null);
  });
});
