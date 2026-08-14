/**
 * Consensus worker — drains pending_consensus by running a second scrape
 * on an independent session for each claimed row, resolving the outcome
 * via resolveConsensus, and writing the snapshot only on 'agree'.
 *
 * Gated by CONSENSUS_WORKER_ENABLED=true (Worker Lifecycle Rule). When
 * unset, logs one clear "disabled" line and returns immediately.
 *
 * Trust contract:
 *   - The snapshot write only fires on outcome='agree'. The caller-
 *     supplied writeFn(snapshotInput) is invoked with the first
 *     observation's metadata + the consensus total; the second
 *     observation's session is the agreement, not the source of record.
 *   - 'disagree' writes nothing. The pending row is marked
 *     'resolved-disagree' for ops review.
 *   - 'inconclusive' (second scrape failed) leaves the pending row for
 *     a retry on the next tick, up to maxAttempts.
 *
 * All collaborators (scrapeFn, writeFn, etc.) are injected so the
 * worker can be exercised end-to-end in unit tests without any real
 * Amazon session or DB.
 */

import {
  claimNextPendingConsensus,
  resolvePendingConsensus,
} from '../services/pendingConsensusQueue.js';
import { resolveConsensus } from '../services/consensusScrape.js';
import {
  setConsensusWorkerRunning,
  recordConsensusWorkerTick,
} from '../state/workerState.js';
import { logger as defaultLogger } from '../utils/logger.js';

const DEFAULT_INTERVAL_MS = 30 * 1000; // 30s — fast enough that suspects
                                       // resolve within ~1 min of enqueue

/**
 * Run one drain step. Returns:
 *   { outcome: 'idle' | 'agree' | 'disagree' | 'inconclusive' | 'error',
 *     claim, resolution }
 *
 * The shape lets callers (tests, /api/health/workers) report what just
 * happened without poking inside the worker.
 *
 * @param {{
 *   db: object,
 *   scrapeFn: (claim) => Promise<{ total: number|null, trust: string|null, attemptId?: string }>,
 *   writeFn: (snapshotInput) => Promise<void>,
 *   logger?: object,
 *   tolerance?: number,
 * }} deps
 */
export async function tickOnce({ db, scrapeFn, writeFn, logger = defaultLogger, tolerance }) {
  if (!db || typeof scrapeFn !== 'function' || typeof writeFn !== 'function') {
    throw new Error('tickOnce requires { db, scrapeFn, writeFn }');
  }
  const claim = await claimNextPendingConsensus(db);
  if (!claim) {
    return { outcome: 'idle', claim: null, resolution: null };
  }

  let secondObservation;
  try {
    secondObservation = await scrapeFn({
      asin: claim.asin,
      marketplace: claim.marketplace,
      claim,
    });
  } catch (err) {
    logger.warn(
      { err: err.message, asin: claim.asin, marketplace: claim.marketplace },
      'Consensus second scrape threw — recording inconclusive'
    );
    const resolution = {
      outcome: 'inconclusive',
      reasons: [`second-scrape-error:${(err.message || 'unknown').slice(0, 40)}`],
    };
    await resolvePendingConsensus(db, claim, resolution);
    return { outcome: 'inconclusive', claim, resolution };
  }

  const decision = resolveConsensus({
    firstTotal: claim.firstObservation?.total ?? null,
    firstTrust: claim.firstObservation?.trust ?? null,
    secondTotal: secondObservation?.total ?? null,
    secondTrust: secondObservation?.trust ?? null,
    tolerance,
  });

  if (decision.outcome === 'agree') {
    try {
      await writeFn({
        asin: claim.asin,
        marketplace: claim.marketplace,
        consensusTotal: decision.consensusTotal,
        firstObservation: claim.firstObservation,
        secondObservation,
        diffRatio: decision.diffRatio,
      });
    } catch (err) {
      // Write failed AFTER consensus agreed — record as inconclusive so
      // the row stays for retry. We do NOT mark agree when the actual
      // snapshot persist didn't happen (snapshot preservation rule).
      logger.warn(
        { err: err.message, asin: claim.asin },
        'Consensus writeFn failed — recording inconclusive'
      );
      const resolution = {
        outcome: 'inconclusive',
        reasons: [`write-error:${(err.message || 'unknown').slice(0, 40)}`],
      };
      await resolvePendingConsensus(db, claim, resolution);
      return { outcome: 'inconclusive', claim, resolution };
    }
  }

  await resolvePendingConsensus(db, claim, decision);
  return { outcome: decision.outcome, claim, resolution: decision };
}

let shuttingDown = false;

export function stopConsensusWorker() {
  shuttingDown = true;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Long-running loop. Sleeps `intervalMs` between ticks. Stops cleanly
 * when stopConsensusWorker() is called or when CONSENSUS_WORKER_ENABLED
 * is not 'true' at call time.
 */
export async function runConsensusWorkerForever({
  db,
  scrapeFn,
  writeFn,
  intervalMs = DEFAULT_INTERVAL_MS,
  logger = defaultLogger,
  enabled = process.env.CONSENSUS_WORKER_ENABLED === 'true',
  tolerance,
} = {}) {
  if (!enabled) {
    logger.info('Consensus worker disabled (CONSENSUS_WORKER_ENABLED!=true)');
    return;
  }
  shuttingDown = false;
  setConsensusWorkerRunning(true);
  logger.info({ intervalMs }, 'Consensus worker started');
  while (!shuttingDown) {
    try {
      const result = await tickOnce({ db, scrapeFn, writeFn, logger, tolerance });
      recordConsensusWorkerTick({ outcome: result.outcome });
    } catch (err) {
      logger.error({ err: err.message }, 'Consensus worker tick threw');
      recordConsensusWorkerTick({ outcome: 'error' });
    }
    if (shuttingDown) break;
    await sleep(intervalMs);
  }
  setConsensusWorkerRunning(false);
  logger.info('Consensus worker stopped');
}
