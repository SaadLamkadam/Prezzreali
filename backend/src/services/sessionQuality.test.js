import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  recordCanaryPass,
  recordCanaryFail,
  getSessionConfidence,
  _resetForTests,
} from './sessionQuality.js';

describe('sessionQuality', () => {
  beforeEach(() => {
    _resetForTests();
  });

  it('returns "unknown" when no canary signal has been recorded', () => {
    assert.equal(getSessionConfidence('DE', new Date().toISOString()), 'unknown');
  });

  it('returns "session_verified" right after a canary pass', () => {
    recordCanaryPass('DE');
    assert.equal(
      getSessionConfidence('DE', new Date().toISOString()),
      'session_verified',
    );
  });

  it('returns "session_suspect" right after a canary fail', () => {
    recordCanaryFail('DE');
    assert.equal(
      getSessionConfidence('DE', new Date().toISOString()),
      'session_suspect',
    );
  });

  it('returns "session_suspect" when fail came after a pass', () => {
    recordCanaryPass('DE');
    return new Promise((resolve) => {
      setTimeout(() => {
        recordCanaryFail('DE');
        assert.equal(
          getSessionConfidence('DE', new Date().toISOString()),
          'session_suspect',
        );
        resolve();
      }, 5);
    });
  });

  it('returns "session_verified" when pass came after a fail', () => {
    recordCanaryFail('DE');
    return new Promise((resolve) => {
      setTimeout(() => {
        recordCanaryPass('DE');
        assert.equal(
          getSessionConfidence('DE', new Date().toISOString()),
          'session_verified',
        );
        resolve();
      }, 5);
    });
  });

  it('returns "session_unverified" when hydration is > 30min after the canary pass', () => {
    recordCanaryPass('DE');
    const longAfter = new Date(Date.now() + 31 * 60 * 1000).toISOString();
    assert.equal(getSessionConfidence('DE', longAfter), 'session_unverified');
  });

  it('keeps marketplaces isolated', () => {
    recordCanaryPass('DE');
    assert.equal(getSessionConfidence('IT', new Date().toISOString()), 'unknown');
  });
});
