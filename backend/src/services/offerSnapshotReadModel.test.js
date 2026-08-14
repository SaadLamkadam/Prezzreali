/**
 * Tests for the OfferSnapshot read model.
 *
 * The read model decides what the UI shows for each (asin, marketplace).
 * The Snapshot Preservation Rule (CLAUDE.md) requires that a failed hydration
 * never erase the last confirmed snapshot: the system must surface both
 * "today's attempt failed" AND "yesterday's confirmed price" in distinct
 * fields. These tests lock that invariant in across all six display states.
 *
 * Pure function tests only — no DB. `deriveDisplayRow` is the contract every
 * route handler renders into the UI.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveDisplayRow,
  DEFAULT_FRESH_WINDOW_MS,
  DEFAULT_STALE_WINDOW_MS,
} from './offerSnapshotReadModel.js';

const NOW = Date.parse('2026-05-13T12:00:00Z');
const ISO_OFFSET = (ms) => new Date(NOW - ms).toISOString();

function confirmed(overrides = {}) {
  return {
    asin: 'B01TEST',
    marketplace: 'DE',
    confidence: 'CONFIRMED_TOTAL',
    totalDeliveredPrice: 24.99,
    shippingPrice: 5.0,
    currency: 'EUR',
    checkedAt: ISO_OFFSET(0),
    ...overrides,
  };
}

function failed(overrides = {}) {
  return {
    asin: 'B01TEST',
    marketplace: 'DE',
    confidence: 'SHIPPING_NOT_STATED',
    failureReason: 'LOCALE_PATTERN_MISS',
    totalDeliveredPrice: null,
    shippingPrice: null,
    currency: 'EUR',
    checkedAt: ISO_OFFSET(0),
    ...overrides,
  };
}

describe('deriveDisplayRow', () => {
  it('CONFIRMED_TODAY: fresh confirmed attempt surfaces its own total', () => {
    const row = deriveDisplayRow({
      marketplace: 'DE',
      latestAttempt: confirmed(),
      lastConfirmed: confirmed(),
      nowMs: NOW,
    });
    assert.equal(row.displayState, 'CONFIRMED_TODAY');
    assert.equal(row.displayTotal, 24.99);
    assert.equal(row.displayShipping, 5.0);
    assert.equal(row.displayFailureReason, null);
    assert.match(row.userMessage, /confirmed today/i);
  });

  it('CONFIRMED_FREE_SHIPPING attempt is treated as confirmed', () => {
    const row = deriveDisplayRow({
      marketplace: 'DE',
      latestAttempt: confirmed({ confidence: 'CONFIRMED_FREE_SHIPPING', shippingPrice: 0, totalDeliveredPrice: 19.99 }),
      lastConfirmed: null,
      nowMs: NOW,
    });
    assert.equal(row.displayState, 'CONFIRMED_TODAY');
    assert.equal(row.displayShipping, 0);
  });

  it('LAST_CONFIRMED_WITH_RECENT_FAILURE: today failed, yesterday confirmed → surface yesterday + failure reason', () => {
    const yesterday = confirmed({ checkedAt: ISO_OFFSET(DEFAULT_FRESH_WINDOW_MS + 60_000) });
    const today = failed({ checkedAt: ISO_OFFSET(0) });
    const row = deriveDisplayRow({
      marketplace: 'DE',
      latestAttempt: today,
      lastConfirmed: yesterday,
      nowMs: NOW,
    });
    assert.equal(row.displayState, 'LAST_CONFIRMED_WITH_RECENT_FAILURE');
    assert.equal(row.displayTotal, 24.99, 'must show yesterday total, not today null');
    assert.equal(row.displayFailureReason, 'LOCALE_PATTERN_MISS');
    assert.match(row.userMessage, /last confirmed/i);
    assert.match(row.userMessage, /failed|LOCALE_PATTERN_MISS/i);
  });

  it('preserves yesterday total even when today returns confidence-only failure (no failureReason)', () => {
    // Bot-degraded session: attempt has no failureReason, only a confidence
    // that isn't confirmable. UI must still show yesterday's confirmed price.
    const yesterday = confirmed({ totalDeliveredPrice: 30.0, checkedAt: ISO_OFFSET(DEFAULT_FRESH_WINDOW_MS * 1.5) });
    const today = {
      asin: 'B01TEST',
      marketplace: 'DE',
      confidence: 'UNVERIFIED_CONTEXT',
      totalDeliveredPrice: null,
      shippingPrice: null,
      currency: 'EUR',
      checkedAt: ISO_OFFSET(0),
    };
    const row = deriveDisplayRow({
      marketplace: 'DE',
      latestAttempt: today,
      lastConfirmed: yesterday,
      nowMs: NOW,
    });
    assert.equal(row.displayState, 'LAST_CONFIRMED_WITH_RECENT_FAILURE');
    assert.equal(row.displayTotal, 30.0);
    assert.equal(row.displayFailureReason, 'UNVERIFIED_CONTEXT');
  });

  it('LAST_CONFIRMED_STALE: confirmed older than stale window', () => {
    const ancient = confirmed({ checkedAt: ISO_OFFSET(DEFAULT_STALE_WINDOW_MS + DEFAULT_FRESH_WINDOW_MS) });
    const row = deriveDisplayRow({
      marketplace: 'DE',
      latestAttempt: ancient,
      lastConfirmed: ancient,
      nowMs: NOW,
    });
    assert.equal(row.displayState, 'LAST_CONFIRMED_STALE');
    assert.match(row.userMessage, /stale/i);
  });

  it('NEVER_CHECKED: no data at all', () => {
    const row = deriveDisplayRow({
      marketplace: 'IT',
      latestAttempt: null,
      lastConfirmed: null,
      nowMs: NOW,
    });
    assert.equal(row.displayState, 'NEVER_CHECKED');
    assert.equal(row.displayTotal, null);
    assert.equal(row.displayShipping, null);
    assert.match(row.userMessage, /not checked|queued/i);
  });

  it('UNAVAILABLE: latest is DELIVERY_NOT_AVAILABLE_TO_MALTA → no fall-through to lastConfirmed', () => {
    // Even if we previously confirmed a price, an unambiguous "no Malta
    // delivery" today means the marketplace stopped shipping the item. We
    // must NOT keep displaying yesterday's price as if still available.
    const today = failed({ confidence: 'DELIVERY_NOT_AVAILABLE_TO_MALTA', failureReason: 'NO_MALTA_DELIVERY' });
    const yesterday = confirmed();
    const row = deriveDisplayRow({
      marketplace: 'DE',
      latestAttempt: today,
      lastConfirmed: yesterday,
      nowMs: NOW,
    });
    assert.equal(row.displayState, 'UNAVAILABLE');
    assert.equal(row.displayTotal, null);
    assert.equal(row.displayShipping, null);
    assert.match(row.userMessage, /does not deliver/i);
  });

  it('FAILED_NO_PRIOR_CONFIRMED: latest failed, no previous confirmed', () => {
    const row = deriveDisplayRow({
      marketplace: 'FR',
      latestAttempt: failed(),
      lastConfirmed: null,
      nowMs: NOW,
    });
    assert.equal(row.displayState, 'FAILED_NO_PRIOR_CONFIRMED');
    assert.equal(row.displayTotal, null);
    assert.equal(row.displayFailureReason, 'LOCALE_PATTERN_MISS');
    assert.match(row.userMessage, /failed/i);
  });

  it('preservation invariant: failed today never zeroes-out a stored lastConfirmed', () => {
    // Lock the Snapshot Preservation Rule (CLAUDE.md) at the read-model
    // boundary: regardless of failure reason, lastConfirmed propagates to
    // the display row when present, so the UI always has both signals.
    const yesterday = confirmed();
    const row = deriveDisplayRow({
      marketplace: 'DE',
      latestAttempt: failed(),
      lastConfirmed: yesterday,
      nowMs: NOW,
    });
    assert.equal(row.lastConfirmed, yesterday, 'lastConfirmed must round-trip into the display row');
    assert.equal(row.displayTotal, yesterday.totalDeliveredPrice);
    assert.notEqual(row.displayTotal, null, 'preservation: today-null must never collapse displayTotal');
  });

  it('window boundary: confirmed exactly at fresh-window edge is still CONFIRMED_TODAY', () => {
    const atEdge = confirmed({ checkedAt: ISO_OFFSET(DEFAULT_FRESH_WINDOW_MS) });
    const row = deriveDisplayRow({
      marketplace: 'DE',
      latestAttempt: atEdge,
      lastConfirmed: null,
      nowMs: NOW,
    });
    assert.equal(row.displayState, 'CONFIRMED_TODAY');
  });

  it('window boundary: 1ms past fresh window degrades to LAST_CONFIRMED_WITH_RECENT_FAILURE', () => {
    const justPast = confirmed({ checkedAt: ISO_OFFSET(DEFAULT_FRESH_WINDOW_MS + 1) });
    const row = deriveDisplayRow({
      marketplace: 'DE',
      latestAttempt: justPast,
      lastConfirmed: null,
      nowMs: NOW,
    });
    assert.equal(row.displayState, 'LAST_CONFIRMED_WITH_RECENT_FAILURE');
  });

  it('customizable windows: shorter fresh window forces faster degradation', () => {
    const row = deriveDisplayRow({
      marketplace: 'DE',
      latestAttempt: confirmed({ checkedAt: ISO_OFFSET(2 * 60 * 60 * 1000) }),
      lastConfirmed: null,
      nowMs: NOW,
      freshWindowMs: 60 * 60 * 1000,
    });
    assert.equal(row.displayState, 'LAST_CONFIRMED_WITH_RECENT_FAILURE');
  });
});
