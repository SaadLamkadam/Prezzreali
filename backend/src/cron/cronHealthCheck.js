/**
 * Cron health check.
 *
 * Read-only sweep that asserts each set-and-forget cron has actually run
 * inside its expected window. If any cron is stale (last success older
 * than its tolerated gap), we emit a single WARN log line with an
 * "ALERT:" prefix — matching the existing pattern in the data-quality
 * cron — so external log-shipping integrations can page on it without
 * a new dependency.
 *
 * CHECKS is exported so /health/deep can consume maxGapMs values for
 * each cron without duplicating the thresholds.
 */

import { getDatabase } from '../db/connection.js';
import { logger as defaultLogger } from '../utils/logger.js';
import { sendAlertEmail } from '../services/alerts.js';

// Separate collection used by backup-mongo.sh via mongosh. Same shape as
// cron_runs so findStaleCrons can query it with the same logic.
const BACKUP_COLLECTION = 'backup_runs';

const H = 60 * 60 * 1000;

// Each entry: name as written to cron_runs, plus the maximum tolerated
// gap between successes. Schedule comments match cron/index.js exactly
// so the two files stay in sync.
export const CHECKS = [
  // schedule: '0 4 * * *'  — 26h leaves a 2h grace window
  { name: 'daily-delivery-refresh', maxGapMs: 26 * H, label: 'daily delivery refresh' },
  // schedule: '30 3 * * *'
  { name: 'catalog-discovery', maxGapMs: 26 * H, label: 'catalog discovery' },
  // schedule: '0 5 * * *'
  { name: 'search-miss-catalog', maxGapMs: 26 * H, label: 'search-miss catalog discovery' },
  // schedule: '0 3 * * *'
  { name: 'featured-requote', maxGapMs: 26 * H, label: 'nightly featured re-quote' },
  // schedule: '0 4 * * 0'  — weekly; 8-day window lets a bank holiday slip
  { name: 'hot-queries', maxGapMs: 192 * H, label: 'weekly hot-queries derivation' },
  // schedule: '30 2 * * *'
  { name: 'catalog-sweep', maxGapMs: 26 * H, label: 'catalog sweep' },
  // schedule: '0 1 * * *'
  { name: 'data-quality', maxGapMs: 26 * H, label: 'daily data-quality' },
  // schedule: '0 6 * * *'
  { name: 'alerts-sweep', maxGapMs: 26 * H, label: 'daily alerts sweep' },
  // schedule: '0 * * * *'  — 90 min = 1.5× the hourly interval
  { name: 'stale-products-DE', maxGapMs: 90 * 60 * 1000, label: 'hourly stale-products DE' },
  { name: 'stale-products-ES', maxGapMs: 90 * 60 * 1000, label: 'hourly stale-products ES' },
  { name: 'stale-products-FR', maxGapMs: 90 * 60 * 1000, label: 'hourly stale-products FR' },
  { name: 'stale-products-IT', maxGapMs: 90 * 60 * 1000, label: 'hourly stale-products IT' },
  // schedule: '*/6 * * * *' staggered — 7h window = 6h interval + 1h grace
  { name: 'canary-check-DE', maxGapMs: 7 * H, label: 'canary ASIN check DE' },
  { name: 'canary-check-ES', maxGapMs: 7 * H, label: 'canary ASIN check ES' },
  { name: 'canary-check-FR', maxGapMs: 7 * H, label: 'canary ASIN check FR' },
  { name: 'canary-check-IT', maxGapMs: 7 * H, label: 'canary ASIN check IT' },
  // schedule: '0 2 * * *' in backup container — 26h = daily + 2h grace
  { name: 'daily-backup', maxGapMs: 26 * H, label: 'daily MongoDB backup', collection: BACKUP_COLLECTION },
];

/**
 * Return the list of stale cron names. Pure — useful for unit testing.
 *
 * @param {Array<{ name: string, finishedAt: Date | string | null }>} lastRuns
 * @param {number} now epoch ms
 * @returns {Array<{ name: string, lastSuccessAt: Date | null, gapMs: number, label: string }>}
 */
export function findStaleCrons(lastRuns, now = Date.now()) {
  const byName = new Map(lastRuns.map((r) => [r.name, r]));
  const stale = [];
  for (const check of CHECKS) {
    const last = byName.get(check.name);
    const lastMs = last?.finishedAt ? new Date(last.finishedAt).getTime() : null;
    const gapMs = lastMs === null ? Infinity : now - lastMs;
    if (gapMs > check.maxGapMs) {
      stale.push({
        name: check.name,
        lastSuccessAt: lastMs ? new Date(lastMs) : null,
        gapMs,
        label: check.label,
      });
    }
  }
  return stale;
}

/**
 * Read latest cron_runs success rows and emit warnings for stale ones.
 * If ALERT_EMAIL_ENABLED=true, also fires a single summary email so the
 * alert reaches an inbox rather than just the log stream.
 */
export async function runCronHealthCheck({
  db = getDatabase(),
  logger = defaultLogger,
  now = Date.now(),
} = {}) {
  const lastRuns = [];
  for (const check of CHECKS) {
    const collectionName = check.collection || 'cron_runs';
    const row = await db
      .collection(collectionName)
      .findOne(
        { name: check.name, status: 'success' },
        { sort: { finishedAt: -1 } }
      );
    lastRuns.push({ name: check.name, finishedAt: row?.finishedAt ?? null });
  }
  const stale = findStaleCrons(lastRuns, now);

  if (stale.length === 0) {
    logger.info({ checks: CHECKS.map((c) => c.name) }, 'Cron health: all green');
    return { ok: true, stale: [] };
  }

  for (const s of stale) {
    logger.warn(
      {
        cron: s.name,
        lastSuccessAt: s.lastSuccessAt?.toISOString() ?? null,
        gapHours: Math.round((s.gapMs / H) * 10) / 10,
      },
      `ALERT: cron "${s.label}" hasn't completed in expected window — investigate worker / scheduler`
    );
  }

  if (process.env.ALERT_EMAIL_ENABLED === 'true') {
    const to = process.env.ALERT_OPS_EMAIL;
    if (to) {
      const subject = `[MPC] ${stale.length} cron(s) stale: ${stale.map((s) => s.name).join(', ')}`;
      const body = stale
        .map((s) => {
          const last = s.lastSuccessAt?.toISOString() ?? 'never';
          const gap = Math.round((s.gapMs / H) * 10) / 10;
          return `${s.name}: last success ${last}, gap ${gap}h (max ${Math.round(CHECKS.find((c) => c.name === s.name)?.maxGapMs / H)}h)`;
        })
        .join('\n');
      sendAlertEmail({ to, subject, body }).catch((err) => {
        logger.warn({ err: err.message }, 'cronHealthCheck: alert email send failed (non-fatal)');
      });
    }
  }

  return { ok: false, stale: stale.map((s) => s.name) };
}
