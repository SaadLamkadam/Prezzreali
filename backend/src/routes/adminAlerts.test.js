/**
 * Tests for POST /api/admin/alerts/test-send — operator smoke endpoint
 * that closes G5 (alert email delivery was unverifiable in dev).
 *
 * Covers:
 *   - 401 when secret missing or wrong
 *   - 200 + ALERT_EMAIL_DISABLED when explicitly disabled
 *   - 200 + ok=true when send succeeds (mocked send injected)
 *   - 502 when provider returns ok=false
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { handleTestSend } from './adminAlerts.js';

const SECRET = 'unit-test-secret';
const baseEnv = {
  SCRAPE_TRIGGER_SECRET: SECRET,
  ALERTS_TEST_RECIPIENT: 'ops@example.test',
};

describe('POST /api/admin/alerts/test-send', () => {
  it('returns 401 when secret header is missing', async () => {
    const result = await handleTestSend({ env: baseEnv });
    assert.equal(result.status, 401);
    assert.equal(result.body.error, 'unauthorized');
  });

  it('returns 401 when secret header is wrong', async () => {
    const result = await handleTestSend({
      headers: { 'x-scrape-secret': 'nope' },
      env: baseEnv,
    });
    assert.equal(result.status, 401);
  });

  it('returns ALERT_EMAIL_DISABLED when ALERTS_EMAIL_ENABLED=false', async () => {
    const result = await handleTestSend({
      headers: { 'x-scrape-secret': SECRET },
      env: { ...baseEnv, ALERTS_EMAIL_ENABLED: 'false' },
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.ok, false);
    assert.equal(result.body.reason, 'ALERT_EMAIL_DISABLED');
  });

  it('returns ok=true + provider + sentTo on success', async () => {
    let received = null;
    const send = async (args) => {
      received = args;
      return { ok: true, provider: 'stub' };
    };
    const result = await handleTestSend({
      headers: { 'x-scrape-secret': SECRET },
      env: baseEnv,
      send,
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.ok, true);
    assert.equal(result.body.provider, 'stub');
    assert.equal(result.body.sentTo, 'ops@example.test');
    assert.equal(received.to, 'ops@example.test');
    assert.ok(received.subject.includes('PrezzReali'));
  });

  it('uses body.to recipient when supplied', async () => {
    let received = null;
    const send = async (args) => {
      received = args;
      return { ok: true, provider: 'resend' };
    };
    const result = await handleTestSend({
      headers: { 'x-scrape-secret': SECRET },
      body: { to: 'override@example.test' },
      env: baseEnv,
      send,
    });
    assert.equal(result.status, 200);
    assert.equal(result.body.sentTo, 'override@example.test');
    assert.equal(received.to, 'override@example.test');
  });

  it('returns 400 when no recipient is configured', async () => {
    const result = await handleTestSend({
      headers: { 'x-scrape-secret': SECRET },
      env: { SCRAPE_TRIGGER_SECRET: SECRET },
    });
    assert.equal(result.status, 400);
    assert.equal(result.body.ok, false);
  });

  it('returns 502 when provider returns ok=false', async () => {
    const send = async () => ({ ok: false, provider: 'resend', error: 'rate limited' });
    const result = await handleTestSend({
      headers: { 'x-scrape-secret': SECRET },
      env: baseEnv,
      send,
    });
    assert.equal(result.status, 502);
    assert.equal(result.body.ok, false);
    assert.equal(result.body.provider, 'resend');
    assert.equal(result.body.error, 'rate limited');
  });
});
