/**
 * Tests for the affiliate redirect classifier.
 *
 * Policy: the affiliate redirect *never* 4xxs the user. Maltese shoppers
 * routinely use parcel-forwarders (Forward2Me, Borderlinx, EUgo) or ship
 * to EU friends/family, so even "no_malta_shipping" listings have a real
 * click-through path. Blocking the click is a hard NO — it costs us
 * affiliate revenue and removes a legitimate option from the user.
 *
 * `classifySlotForRedirect` produces a label used purely for analytics
 * (logged with the redirect, never gates the redirect itself).
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { classifySlotForRedirect } from './affiliate.js';

const SOURCE_FILE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  './affiliate.js'
);

describe('classifySlotForRedirect', () => {
  it('returns "unknown" when no price slot exists for the marketplace', () => {
    assert.equal(classifySlotForRedirect(undefined), 'unknown');
  });

  it('returns "verifying" while the slot is still being hydrated', () => {
    const slot = { availabilityStatus: 'available', shippingPrice: null, needsHydration: true };
    assert.equal(classifySlotForRedirect(slot), 'verifying');
  });

  it('returns "ok" for a confirmed-available row, even when shipping is null', () => {
    // Hydration ran, Amazon just didn't expose Malta shipping inline. The
    // user can still click — Amazon's checkout figures it out.
    const slot = { availabilityStatus: 'available', shippingPrice: null, needsHydration: false };
    assert.equal(classifySlotForRedirect(slot), 'ok');
  });

  it('returns "ok" for a confirmed-available row with a shipping price', () => {
    const slot = { availabilityStatus: 'available', shippingPrice: 8.5, needsHydration: false };
    assert.equal(classifySlotForRedirect(slot), 'ok');
  });

  it('returns "ok" for a restricted (limited stock) row', () => {
    const slot = { availabilityStatus: 'restricted', shippingPrice: 5.99, needsHydration: false };
    assert.equal(classifySlotForRedirect(slot), 'ok');
  });

  it('returns "no_malta_shipping" when Amazon explicitly refuses Malta', () => {
    // Even this case redirects — the classifier just records the hint.
    assert.equal(
      classifySlotForRedirect({ availabilityStatus: 'no_malta_shipping' }),
      'no_malta_shipping'
    );
  });

  it('returns "unavailable" for hard_unavailable', () => {
    assert.equal(
      classifySlotForRedirect({ availabilityStatus: 'hard_unavailable' }),
      'unavailable'
    );
  });

  it('returns "not_sold_here" for not_sold_here', () => {
    assert.equal(
      classifySlotForRedirect({ availabilityStatus: 'not_sold_here' }),
      'not_sold_here'
    );
  });
});

// ---------------------------------------------------------------------------
// Source-level invariant guard.
//
// The affiliate redirect is contractually always-302, never-4xx-on-status.
// Maltese shoppers route around Amazon's Malta restrictions via parcel-
// forwarders and EU friends, so a 409 here destroys a legitimate purchase
// path AND torches the affiliate commission. This guard fails if anyone
// re-introduces a "this marketplace does not deliver" or `status(409)`
// code path inside affiliate.js — even if the surrounding tests are
// edited to match. Defense in depth.
// ---------------------------------------------------------------------------

describe('affiliate.js source-level invariants', () => {
  const source = readFileSync(SOURCE_FILE, 'utf8');

  it('never contains the legacy "does not deliver this product to Malta" message', () => {
    assert.ok(
      !/does not deliver this product to Malta/i.test(source),
      'affiliate.js must not contain the legacy block message'
    );
  });

  it('never returns 409 anywhere in the file', () => {
    // No status(409). We allow res.status(400) for malformed input and
    // res.status(500) for surfaced server errors — both of those are
    // distinct from a "we know better than the user about Malta" 409.
    assert.ok(
      !/status\(\s*409\s*\)/.test(source),
      'affiliate.js must not return 409 — the redirect is always-on'
    );
  });

  it('never references the removed "decideRedirectBlock" / blocking helpers', () => {
    // If a future refactor re-introduces a blocking helper, force a
    // conscious decision to remove this guard rather than letting it
    // slip through silently.
    assert.ok(
      !/decideRedirectBlock|BLOCKING_STATUSES/.test(source),
      'affiliate.js must not re-introduce the blocking helper'
    );
  });
});
