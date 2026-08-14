/**
 * Session warmer — keeps Malta-context sessions alive in background via a
 * periodic cron. Each session expires after SESSION_TTL_MS (~25min), so we
 * refresh them every 20 minutes to keep 4 warm sessions (one per marketplace)
 * ready for on-demand use.
 *
 * This decouples the costly address-change POST (800ms) from the hydration
 * request path, allowing hydration to grab a pre-warmed client in <1ms instead
 * of waiting for a fresh bootstrap.
 */

import { getMaltaClient } from '../services/amazonSession.js';
import { logger } from '../utils/logger.js';

const MARKETPLACES = ['DE', 'IT', 'FR', 'ES'];

export async function runSessionWarmer() {
  const startedAt = Date.now();
  const results = await Promise.allSettled(
    MARKETPLACES.map(async (marketplace) => {
      const mpStart = Date.now();
      const { client, maltaContextConfirmed } = await getMaltaClient(marketplace);
      const mpDuration = Date.now() - mpStart;
      return {
        marketplace,
        durationMs: mpDuration,
        maltaContextConfirmed,
      };
    })
  );

  const successes = [];
  const failures = [];

  for (const result of results) {
    if (result.status === 'fulfilled') {
      successes.push(result.value);
    } else {
      failures.push(result.reason);
    }
  }

  const totalDurationMs = Date.now() - startedAt;
  const successCount = successes.length;

  if (failures.length === 0) {
    logger.info(
      {
        successCount,
        totalDurationMs,
        details: successes.map((s) => ({
          marketplace: s.marketplace,
          durationMs: s.durationMs,
          maltaContextConfirmed: s.maltaContextConfirmed,
        })),
      },
      'Session warmer completed — all marketplaces ready'
    );
  } else {
    logger.warn(
      {
        successCount,
        failureCount: failures.length,
        totalDurationMs,
        errors: failures.map((e) => ({ message: e?.message || String(e) })),
        details: successes.map((s) => ({
          marketplace: s.marketplace,
          durationMs: s.durationMs,
        })),
      },
      `Session warmer completed with ${failures.length} failures`
    );
  }
}

export async function startSessionWarmerCron(intervalMs = 20 * 60_000) {
  // Warm immediately on startup
  await runSessionWarmer().catch((err) => {
    logger.error({ err: err?.message }, 'Initial session warm failed');
  });

  // Then repeat on interval
  const intervalId = setInterval(() => {
    runSessionWarmer().catch((err) => {
      logger.error({ err: err?.message }, 'Session warm cron failed');
    });
  }, intervalMs);

  logger.info({ intervalMs }, 'Session warmer cron started');
  return intervalId;
}
