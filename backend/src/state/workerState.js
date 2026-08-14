/**
 * In-process worker runtime state singleton.
 *
 * Updated by workers as they run, read by GET /api/health/workers.
 * Distinct from `workerMode` (config flags) in routes/health.js:
 *   - workerMode answers "is the worker enabled by config?"
 *   - workerState answers "is the worker actually running right now?"
 *
 * Module-level singleton — safe in single-process Railway deploys.
 * Resets on every container restart, so `startedAt` doubles as the
 * worker's boot time; compare against process uptime to detect a
 * mid-session crash + recovery.
 */

const state = {
  refreshWorker: {
    running: false,
    startedAt: null,
    lastDrainAt: null,
    drainedSince: 0,
    lastBatchSize: 0,
    consecutiveErrors: 0,
  },
  searchRefreshWorker: {
    running: false,
    startedAt: null,
    lastTickAt: null,
    queriesRefreshedSince: 0,
    consecutiveFailures: 0,
  },
  sitemapWatcher: {
    running: false,
    startedAt: null,
    lastTickAt: null,
    lastTickSummary: null,
    totalEnqueuedSince: 0,
    consecutiveErrors: 0,
  },
  consensusWorker: {
    running: false,
    startedAt: null,
    lastTickAt: null,
    outcomes: {
      idle: 0,
      agree: 0,
      disagree: 0,
      inconclusive: 0,
      error: 0,
    },
  },
};

export function setRefreshWorkerRunning(running) {
  state.refreshWorker.running = Boolean(running);
  if (running && !state.refreshWorker.startedAt) {
    state.refreshWorker.startedAt = new Date().toISOString();
  }
}

export function recordDrain(batchSize) {
  state.refreshWorker.lastDrainAt = new Date().toISOString();
  state.refreshWorker.drainedSince += batchSize;
  state.refreshWorker.lastBatchSize = batchSize;
  state.refreshWorker.consecutiveErrors = 0;
}

export function recordRefreshWorkerError() {
  state.refreshWorker.consecutiveErrors += 1;
}

export function setSearchRefreshWorkerRunning(running) {
  state.searchRefreshWorker.running = Boolean(running);
  if (running && !state.searchRefreshWorker.startedAt) {
    state.searchRefreshWorker.startedAt = new Date().toISOString();
  }
}

/**
 * Record a search-refresh tick.
 *
 * @param {object} opts
 * @param {boolean} opts.ok - whether the refresh succeeded
 * @param {boolean} [opts.idle=false] - true when the loop ran but had no
 *   stale query to refresh. Idle ticks still update lastTickAt so operators
 *   can distinguish "worker alive but queue is fresh" from "worker dead".
 *   Idle ticks must NOT touch the success/failure counters.
 */
export function recordSearchRefreshTickState({ ok, idle = false }) {
  state.searchRefreshWorker.lastTickAt = new Date().toISOString();
  if (idle) return;
  if (ok) {
    state.searchRefreshWorker.queriesRefreshedSince += 1;
    state.searchRefreshWorker.consecutiveFailures = 0;
  } else {
    state.searchRefreshWorker.consecutiveFailures += 1;
  }
}

export function setSitemapWatcherRunning(running) {
  state.sitemapWatcher.running = Boolean(running);
  if (running && !state.sitemapWatcher.startedAt) {
    state.sitemapWatcher.startedAt = new Date().toISOString();
  }
}

export function setConsensusWorkerRunning(running) {
  state.consensusWorker.running = Boolean(running);
  if (running && !state.consensusWorker.startedAt) {
    state.consensusWorker.startedAt = new Date().toISOString();
  }
}

/**
 * Record one sitemap watcher tick outcome. `summary` is the structured
 * per-marketplace summary returned by tickOnce; we store the latest so
 * /api/health/workers can show "what did the last cycle do."
 */
export function recordSitemapWatcherTick({ ok, summary }) {
  state.sitemapWatcher.lastTickAt = new Date().toISOString();
  if (summary && typeof summary === 'object') {
    state.sitemapWatcher.lastTickSummary = summary;
    state.sitemapWatcher.totalEnqueuedSince +=
      typeof summary.totalEnqueued === 'number' ? summary.totalEnqueued : 0;
  }
  if (ok) {
    state.sitemapWatcher.consecutiveErrors = 0;
  } else {
    state.sitemapWatcher.consecutiveErrors += 1;
  }
}

/**
 * Record one consensus worker tick outcome.
 * @param {{ outcome: 'idle'|'agree'|'disagree'|'inconclusive'|'error' }} args
 */
export function recordConsensusWorkerTick({ outcome }) {
  state.consensusWorker.lastTickAt = new Date().toISOString();
  if (outcome && outcome in state.consensusWorker.outcomes) {
    state.consensusWorker.outcomes[outcome] += 1;
  }
}

export function getWorkerState() {
  return JSON.parse(JSON.stringify(state));
}

// Test-only — clears state between unit tests so counters don't leak.
export function _resetWorkerStateForTests() {
  state.refreshWorker = {
    running: false,
    startedAt: null,
    lastDrainAt: null,
    drainedSince: 0,
    lastBatchSize: 0,
    consecutiveErrors: 0,
  };
  state.searchRefreshWorker = {
    running: false,
    startedAt: null,
    lastTickAt: null,
    queriesRefreshedSince: 0,
    consecutiveFailures: 0,
  };
  state.sitemapWatcher = {
    running: false,
    startedAt: null,
    lastTickAt: null,
    lastTickSummary: null,
    totalEnqueuedSince: 0,
    consecutiveErrors: 0,
  };
  state.consensusWorker = {
    running: false,
    startedAt: null,
    lastTickAt: null,
    outcomes: { idle: 0, agree: 0, disagree: 0, inconclusive: 0, error: 0 },
  };
}
