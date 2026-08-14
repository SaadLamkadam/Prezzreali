/**
 * Pure-function tests for the alerts service.
 *
 * The Mongo paths (findCurrentCheapest, findFiringAlerts) are best
 * exercised against a real database in integration tests. Here we lock
 * the security-critical pieces:
 *   - HMAC unsubscribe tokens are tamper-resistant and round-trip cleanly.
 *   - shouldFireAlert obeys the priceThreshold contract precisely.
 *   - formatAlertEmail produces predictable copy that can't accidentally
 *     drop the unsubscribe link.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  issueUnsubscribeToken,
  verifyUnsubscribeToken,
  shouldFireAlert,
  formatAlertEmail,
  sendViaResend,
} from './alerts.js';

describe('issueUnsubscribeToken / verifyUnsubscribeToken', () => {
  it('round-trips a clean token', () => {
    const token = issueUnsubscribeToken({
      alertId: '650a1b2c3d4e5f6a7b8c9d0e',
      email: 'user@example.com',
    });
    const decoded = verifyUnsubscribeToken(token);
    assert.equal(decoded.alertId, '650a1b2c3d4e5f6a7b8c9d0e');
    assert.equal(decoded.email, 'user@example.com');
  });

  it('rejects a token with a tampered signature', () => {
    const token = issueUnsubscribeToken({
      alertId: '650a1b2c3d4e5f6a7b8c9d0e',
      email: 'user@example.com',
    });
    // Flip a byte in the base64-decoded form, re-encode.
    const decoded = Buffer.from(token, 'base64url').toString('utf8');
    const tampered = decoded.slice(0, -1) + (decoded.endsWith('a') ? 'b' : 'a');
    const tamperedToken = Buffer.from(tampered, 'utf8').toString('base64url');
    assert.equal(verifyUnsubscribeToken(tamperedToken), null);
  });

  it('rejects garbage input', () => {
    assert.equal(verifyUnsubscribeToken(''), null);
    assert.equal(verifyUnsubscribeToken('not-a-token'), null);
    assert.equal(verifyUnsubscribeToken('abc.def.ghi'), null);
  });

  it('normalises email case at issue time', () => {
    const a = issueUnsubscribeToken({ alertId: 'a', email: 'User@Example.COM' });
    const b = issueUnsubscribeToken({ alertId: 'a', email: 'user@example.com' });
    assert.equal(a, b);
  });
});

describe('shouldFireAlert', () => {
  const baseAlert = { _id: '1', email: 'a@b.com', notified: false };
  const cheapest = { totalPrice: 49.99, marketplace: 'DE', currency: '€' };

  it('does not fire when already notified', () => {
    assert.equal(shouldFireAlert({ ...baseAlert, notified: true }, cheapest), false);
  });

  it('does not fire when there is no current cheapest (no offer yet)', () => {
    assert.equal(shouldFireAlert(baseAlert, null), false);
  });

  it('fires for back-in-stock alerts (no priceThreshold) on any offer', () => {
    assert.equal(shouldFireAlert({ ...baseAlert, priceThreshold: null }, cheapest), true);
    assert.equal(shouldFireAlert({ ...baseAlert }, cheapest), true);
  });

  it('fires for price-watch alerts ONLY when total ≤ threshold', () => {
    assert.equal(shouldFireAlert({ ...baseAlert, priceThreshold: 50 }, cheapest), true);
    assert.equal(shouldFireAlert({ ...baseAlert, priceThreshold: 49.99 }, cheapest), true);
    assert.equal(shouldFireAlert({ ...baseAlert, priceThreshold: 49 }, cheapest), false);
  });

  it('fires at exact threshold (≤, not <)', () => {
    assert.equal(shouldFireAlert({ ...baseAlert, priceThreshold: 49.99 }, cheapest), true);
  });
});

describe('formatAlertEmail', () => {
  const baseAlert = {
    _id: '1',
    email: 'user@example.com',
    canonical_product_id: 'B0TEST123',
    notified: false,
  };
  const cheapest = {
    asin: 'B0TEST123',
    canonicalTitle: 'Echo Dot 5th Gen',
    totalPrice: 39.99,
    marketplace: 'DE',
    currency: '€',
  };

  it('always includes the unsubscribe URL — non-negotiable', () => {
    const { body } = formatAlertEmail({
      alert: baseAlert,
      currentCheapest: cheapest,
      unsubscribeUrl: 'https://example.com/api/alerts/unsubscribe?token=abc',
      frontendUrl: 'https://example.com',
    });
    assert.ok(body.includes('https://example.com/api/alerts/unsubscribe?token=abc'));
  });

  it('uses "Price drop" subject for price-watch alerts', () => {
    const { subject } = formatAlertEmail({
      alert: { ...baseAlert, priceThreshold: 45 },
      currentCheapest: cheapest,
      unsubscribeUrl: 'x',
      frontendUrl: 'https://example.com',
    });
    assert.match(subject, /price drop/i);
  });

  it('uses "Now in stock" subject for back-in-stock alerts', () => {
    const { subject } = formatAlertEmail({
      alert: { ...baseAlert, priceThreshold: null },
      currentCheapest: cheapest,
      unsubscribeUrl: 'x',
      frontendUrl: 'https://example.com',
    });
    assert.match(subject, /in stock/i);
  });

  it('builds the compare URL from canonical_product_id when present', () => {
    const { body } = formatAlertEmail({
      alert: baseAlert,
      currentCheapest: cheapest,
      unsubscribeUrl: 'x',
      frontendUrl: 'https://example.com',
    });
    assert.ok(body.includes('https://example.com/compare?q=B0TEST123'));
  });

  it('builds the compare URL from search_query when no canonical id', () => {
    const { body } = formatAlertEmail({
      alert: { ...baseAlert, canonical_product_id: null, search_query: 'kindle paperwhite' },
      currentCheapest: cheapest,
      unsubscribeUrl: 'x',
      frontendUrl: 'https://example.com',
    });
    assert.ok(body.includes('q=kindle%20paperwhite'));
  });
});

describe('sendViaResend', () => {
  function fakeFetch(impl) {
    const calls = [];
    const fn = async (url, init) => {
      calls.push({ url, init });
      return impl(url, init);
    };
    fn.calls = calls;
    return fn;
  }

  it('POSTs to api.resend.com/emails with Bearer auth and JSON body', async () => {
    const fetchImpl = fakeFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ id: 'msg_123' }),
      text: async () => '',
    }));
    const result = await sendViaResend({
      to: 'user@example.com',
      subject: 'Hello',
      body: 'World',
      apiKey: 'rk_test',
      from: 'PrezzReali <alerts@example.com>',
      fetchImpl,
    });
    assert.equal(fetchImpl.calls.length, 1);
    const { url, init } = fetchImpl.calls[0];
    assert.equal(url, 'https://api.resend.com/emails');
    assert.equal(init.method, 'POST');
    assert.equal(init.headers.Authorization, 'Bearer rk_test');
    const payload = JSON.parse(init.body);
    assert.deepEqual(payload.to, ['user@example.com']);
    assert.equal(payload.subject, 'Hello');
    assert.equal(payload.text, 'World');
    assert.equal(payload.from, 'PrezzReali <alerts@example.com>');
    assert.equal(result.ok, true);
    assert.equal(result.providerMessageId, 'msg_123');
  });

  it('throws on a non-2xx response with status + body in the message', async () => {
    const fetchImpl = fakeFetch(async () => ({
      ok: false,
      status: 422,
      text: async () => 'invalid_to',
      json: async () => ({}),
    }));
    await assert.rejects(
      sendViaResend({
        to: 'bad',
        subject: 'x',
        body: 'x',
        apiKey: 'k',
        from: 'f',
        fetchImpl,
      }),
      /Resend 422.*invalid_to/
    );
  });

  it('returns providerMessageId=null when Resend omits id', async () => {
    const fetchImpl = fakeFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({}),
      text: async () => '',
    }));
    const result = await sendViaResend({
      to: 'x',
      subject: 'x',
      body: 'x',
      apiKey: 'k',
      from: 'f',
      fetchImpl,
    });
    assert.equal(result.ok, true);
    assert.equal(result.providerMessageId, null);
  });

  it('truncates a hostile error body to 300 chars', async () => {
    const huge = 'x'.repeat(5000);
    const fetchImpl = fakeFetch(async () => ({
      ok: false,
      status: 500,
      text: async () => huge,
      json: async () => ({}),
    }));
    await assert.rejects(
      sendViaResend({ to: 'x', subject: 'x', body: 'x', apiKey: 'k', from: 'f', fetchImpl }),
      (err) => err.message.length < 400
    );
  });
});
