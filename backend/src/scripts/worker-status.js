/**
 * worker:status — read-only operator snapshot.
 *
 * Reports:
 *   - backend /health (if reachable)
 *   - resolved worker lifecycle flags from current env
 *   - catalog count and queued count if Mongo is reachable
 *
 * No Amazon calls. No writes. Best-effort: missing pieces are reported
 * as "unavailable", never thrown.
 */

import 'dotenv/config';
import { getWorkerLifecycleConfig } from '../config/workerLifecycle.js';

const HEALTH_URL = process.env.HEALTH_URL || 'http://localhost:5001/health';
const HEALTH_TIMEOUT_MS = 1500;

async function fetchHealth() {
  try {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), HEALTH_TIMEOUT_MS);
    const res = await fetch(HEALTH_URL, { signal: ac.signal });
    clearTimeout(t);
    if (!res.ok && res.status !== 200) {
      return { ok: false, status: res.status };
    }
    const body = await res.json();
    return { ok: true, status: res.status, body };
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  }
}

async function fetchDbCounts() {
  if (process.env.SKIP_DB === 'true') {
    return { skipped: true };
  }
  try {
    const { connectDatabase, getDatabase } = await import('../db/connection.js');
    const connectPromise = connectDatabase();
    const timeout = new Promise((_, reject) =>
      setTimeout(() => reject(new Error('connect timeout')), 2000),
    );
    await Promise.race([connectPromise, timeout]);
    const db = getDatabase();
    const [products, queued] = await Promise.all([
      db.collection('products').estimatedDocumentCount(),
      db
        .collection('refresh_jobs')
        .countDocuments({ status: { $in: ['pending', 'in_progress'] } })
        .catch(() => null),
    ]);
    return { products, queued };
  } catch (error) {
    return { error: error?.message || String(error) };
  }
}

(async () => {
  const lifecycle = getWorkerLifecycleConfig();
  const health = await fetchHealth();
  const counts = await fetchDbCounts();

  console.log('worker:status');
  console.log('');
  console.log('  Backend health:');
  if (health.ok) {
    console.log(`    URL:           ${HEALTH_URL}`);
    console.log(`    HTTP status:   ${health.status}`);
    console.log(`    Status:        ${health.body?.status}`);
    console.log(`    Uptime (s):    ${Math.round(health.body?.uptime || 0)}`);
    console.log(`    Commit:        ${health.body?.commitHash || 'unknown'}`);
    console.log(`    DB ok:         ${health.body?.db?.ok}`);
  } else {
    console.log(`    URL:           ${HEALTH_URL}`);
    console.log(`    UNREACHABLE:   ${health.error || `HTTP ${health.status}`}`);
  }

  console.log('');
  console.log('  Worker flags (from process env):');
  console.log(`    SCRAPER_ENABLED:                ${lifecycle.scraperEnabled}`);
  console.log(`    REFRESH_WORKER_ENABLED:         ${lifecycle.refreshWorkerEnabled}`);
  console.log(`    CATALOG_CRAWLER_ENABLED:        ${lifecycle.catalogCrawlerEnabled}`);
  console.log(`    PRICE_ALERTS_ENABLED:           ${lifecycle.priceAlertsEnabled}`);
  console.log(`    SEARCH_REFRESH_WORKER_ENABLED:  ${lifecycle.searchRefreshEnabled}`);
  console.log(`    SKIP_CRON:                      ${lifecycle.cronDisabled}`);

  console.log('');
  console.log('  Catalog (read-only):');
  if (counts.skipped) {
    console.log('    SKIP_DB=true — DB not consulted');
  } else if (counts.error) {
    console.log(`    UNAVAILABLE: ${counts.error}`);
  } else {
    console.log(`    Products:        ${counts.products}`);
    console.log(`    Queued jobs:     ${counts.queued ?? 'unavailable'}`);
  }
})().catch((error) => {
  console.error('worker:status failed:', error?.message || error);
  process.exit(1);
});
