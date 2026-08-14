/**
 * Phase 7 — process-local snapshot index status tracker.
 *
 * Holds the result of the one-shot ensureOfferSnapshotIndexes call performed
 * during bringUpInfrastructure. Exposed in /health so operators can verify
 * the indexes were created without re-importing the store from the route layer
 * (route layer is forbidden from importing offerSnapshotStore — see Phase 6
 * import-surface audit).
 *
 * Possible states:
 *   - { state: 'pending' }                — startup not yet reached the call
 *   - { state: 'ok',     attemptedAt }    — createIndex calls succeeded once
 *   - { state: 'failed', attemptedAt, error } — call threw; API still serves
 *   - { state: 'skipped' }                — DB connect was skipped or failed
 */

let status = { state: 'pending' };
let invocationCount = 0;

export function setSnapshotIndexStatus(next) {
  status = { ...next };
  if (next.state === 'ok' || next.state === 'failed') {
    invocationCount += 1;
  }
}

export function getSnapshotIndexStatus() {
  return { ...status };
}

export function getSnapshotIndexInvocationCount() {
  return invocationCount;
}

export function _resetSnapshotIndexStatusForTests() {
  status = { state: 'pending' };
  invocationCount = 0;
}
