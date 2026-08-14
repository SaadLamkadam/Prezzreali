/**
 * Reverification sweep — runs hourly.
 *
 * Finds offers flagged needsReverification=true by Phase 1 guards
 * (delivery > 45 days, basePrice outside €0.50–€50k, session_suspect rows
 * requeued by Guard 3/4) and enqueues them at HIGH priority into the same
 * queue refreshWorker drains.
 *
 * Capped at MAX_ENQUEUE_PER_CYCLE per cycle to avoid flooding the queue when
 * a one-shot migration backfills a large number of flagged rows.
 *
 * Skips when SKIP_DB=true. Writes a cron_runs row on every tick so
 * cronHealthCheck can detect stalls.
 */

import { getDatabase } from '../db/connection.js';
import { enqueue as enqueueDefault, PRIORITY } from '../services/refreshQueue.js';
import { logger as defaultLogger } from '../utils/logger.js';

export const MAX_ENQUEUE_PER_CYCLE = 1000;

/**
 * Enqueue a high-priority hydrate job for every price row currently flagged
 * needsReverification.
 *
 * @param {object} [opts]
 * @param {import('mongodb').Db} [opts.db]
 * @param {(job: object) => Promise<unknown>} [opts.enqueue]
 * @param {{ info: Function, error: Function, warn?: Function }} [opts.logger]
 * @param {number} [opts.cap]
 * @returns {Promise<{ enqueuedCount: number, candidates: number, status: 'success' | 'failed' | 'skipped' }>}
 */
export async function runReverificationSweep({
  db,
  enqueue = enqueueDefault,
  logger = defaultLogger,
  cap = MAX_ENQUEUE_PER_CYCLE,
} = {}) {
  if (process.env.SKIP_DB === 'true') {
    logger.info('Reverification sweep: SKIP_DB=true, skipping');
    return { enqueuedCount: 0, candidates: 0, status: 'skipped' };
  }

  const targetDb = db || getDatabase();
  let enqueuedCount = 0;
  let candidates = 0;
  let status = 'success';

  try {
    const products = await targetDb
      .collection('products')
      .find({ 'prices.needsReverification': true })
      .project({ asin: 1, prices: 1 })
      .limit(cap)
      .toArray();

    for (const product of products) {
      for (const price of product.prices || []) {
        if (!price.needsReverification) continue;
        if (!price.marketplace) continue;
        candidates += 1;
        if (enqueuedCount >= cap) continue;
        try {
          await enqueue({
            type: 'hydrate',
            asin: product.asin,
            marketplace: price.marketplace,
            priority: PRIORITY.HIGH,
            reason: 'reverification_sweep',
          });
          enqueuedCount += 1;
        } catch (err) {
          logger.error(
            { err: err?.message, asin: product.asin, marketplace: price.marketplace, action: 'reverification_enqueue' },
            'Reverification sweep: enqueue failed'
          );
        }
      }
    }

    logger.info(
      { enqueuedCount, candidates },
      'Cron: reverification sweep enqueued'
    );
  } catch (err) {
    status = 'failed';
    logger.error(
      { err: err?.message, action: 'reverification_sweep' },
      'Reverification sweep: DB query failed'
    );
  }

  try {
    await targetDb.collection('cron_runs').insertOne({
      name: 'reverification-sweep',
      status,
      finishedAt: new Date(),
      enqueuedCount,
      candidates,
    });
  } catch (err) {
    logger.error(
      { err: err?.message, action: 'reverification_sweep_cron_runs' },
      'Reverification sweep: cron_runs insert failed (non-fatal)'
    );
  }

  return { enqueuedCount, candidates, status };
}
