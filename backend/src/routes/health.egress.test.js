import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

function computeEgressStatus({ confirmed = 0, total = 0, degradedSessionRate = null, allowNonMalta = false } = {}) {
  return {
    confirmedRate: total > 0 ? confirmed / total : null,
    degraded: degradedSessionRate !== null ? degradedSessionRate > 0.5 : null,
    alert: confirmed === 0 && !allowNonMalta ? 'CRITICAL: zero Malta context confirmations' : null,
  };
}

describe('egressStatus computation', () => {
  it('emits CRITICAL alert when confirmed=0 and override not set', () => {
    const s = computeEgressStatus({ confirmed: 0, total: 0 });
    assert.equal(s.alert, 'CRITICAL: zero Malta context confirmations');
  });

  it('no alert when confirmed>0', () => {
    const s = computeEgressStatus({ confirmed: 5, total: 10 });
    assert.equal(s.alert, null);
  });

  it('no alert with ALLOW_NON_MALTA_EGRESS override', () => {
    const s = computeEgressStatus({ confirmed: 0, allowNonMalta: true });
    assert.equal(s.alert, null);
  });

  it('confirmedRate is null when total=0', () => {
    const s = computeEgressStatus({ confirmed: 0, total: 0 });
    assert.equal(s.confirmedRate, null);
  });

  it('degraded=false when degradedSessionRate is low', () => {
    const s = computeEgressStatus({ degradedSessionRate: 0.2 });
    assert.equal(s.degraded, false);
  });
});
