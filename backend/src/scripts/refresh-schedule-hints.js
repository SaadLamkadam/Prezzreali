/**
 * Refresh scrape_schedule_hints from worker_metrics_hourly.
 *
 * Cron-ready. Idempotent: writeScheduleHints replaces the prior set.
 * Safe to run hourly; the input window is the trailing 14 days by default
 * (override with HINT_WINDOW_HOURS=NN).
 *
 * Standalone (no server import) so it can be wired into Railway cron or
 * run as a one-shot script without booting the full Express app.
 *
 * Usage:
 *   node src/scripts/refresh-schedule-hints.js
 *   HINT_WINDOW_HOURS=336 node src/scripts/refresh-schedule-hints.js
 */

import { connectDatabase, disconnectDatabase } from '../db/connection.js';
import { getRecentWorkerRollups } from '../services/workerMetrics.js';
import {
  aggregateHourlyRollups,
  writeScheduleHints,
} from '../services/learnedSchedule.js';
import { logger } from '../utils/logger.js';

const DEFAULT_WINDOW_HOURS = 14 * 24; // 14 days

export async function refreshHints({
  db,
  windowHours = DEFAULT_WINDOW_HOURS,
  minObservations,
} = {}) {
  if (!db) throw new Error('refreshHints requires { db }');

  const rollups = await getRecentWorkerRollups({ db, hours: windowHours });
  const hints = aggregateHourlyRollups(rollups, {
    ...(typeof minObservations === 'number' ? { minObservations } : {}),
  });
  const written = await writeScheduleHints(db, hints);

  return {
    windowHours,
    rollupsScanned: rollups.length,
    hintsWritten: written,
    sampleHint: hints[0] || null,
  };
}

// Direct CLI entry point — only runs when this file is invoked as the main
// module. Imported uses (tests, future cron job) call refreshHints() with
// an injected db.
const isMainModule =
  import.meta.url === `file://${process.argv[1]}` ||
  import.meta.url.endsWith(process.argv[1] || '');

if (isMainModule) {
  const windowHours = Number(process.env.HINT_WINDOW_HOURS) || DEFAULT_WINDOW_HOURS;
  try {
    await connectDatabase();
    const { getDatabase } = await import('../db/connection.js');
    const summary = await refreshHints({
      db: getDatabase(),
      windowHours,
    });
    logger.info(summary, '✓ schedule hints refresh complete');
    await disconnectDatabase();
    process.exit(0);
  } catch (err) {
    logger.error({ err: err.message }, '✗ schedule hints refresh failed');
    try { await disconnectDatabase(); } catch {}
    process.exit(1);
  }
}
