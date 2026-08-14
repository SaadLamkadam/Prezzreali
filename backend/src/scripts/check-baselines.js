/**
 * Baseline checker — runs the empirical measurements documented in
 * BASELINES.md and compares them against the Expected / Alert thresholds.
 *
 * Exits 0 on PASS, 1 on FAIL (any Alert-band metric).
 * WARN-band entries (degradation but not yet alerting) are reported
 * without failing the run.
 *
 * Run with:  npm run check:baselines
 *           [BACKEND_URL=http://localhost:5001] [SAMPLES=5]
 */

import 'dotenv/config';
import { connectDatabase, disconnectDatabase, getDatabase } from '../db/connection.js';

const BACKEND_URL = process.env.BACKEND_URL || 'http://localhost:5001';
const SAMPLES = parseInt(process.env.SAMPLES || '5', 10);

const isTty = process.stdout.isTTY === true;
const RED = isTty ? '\x1b[31m' : '';
const GREEN = isTty ? '\x1b[32m' : '';
const YELLOW = isTty ? '\x1b[33m' : '';
const DIM = isTty ? '\x1b[2m' : '';
const RESET = isTty ? '\x1b[0m' : '';

const results = { pass: 0, warn: 0, fail: 0 };

function pad(s, n) {
  s = String(s);
  return s.length >= n ? s : s + ' '.repeat(n - s.length);
}

function report(level, name, value, expected, action) {
  const tag = level === 'PASS' ? `${GREEN}PASS${RESET}`
    : level === 'WARN' ? `${YELLOW}WARN${RESET}`
    : `${RED}FAIL${RESET}`;
  const line = `${tag}  ${pad(name, 42)} ${pad(value, 18)} ${DIM}${expected}${RESET}`;
  console.log(line);
  if (action) console.log(`       ${DIM}→ ${action}${RESET}`);
  results[level.toLowerCase()]++;
}

async function timeRequest(path, samples = SAMPLES) {
  const times = [];
  for (let i = 0; i < samples; i++) {
    const t0 = process.hrtime.bigint();
    try {
      await fetch(`${BACKEND_URL}${path}`);
    } catch (err) {
      return { ms: null, error: err?.message || 'fetch failed' };
    }
    const t1 = process.hrtime.bigint();
    times.push(Number(t1 - t0) / 1e6);
  }
  times.sort((a, b) => a - b);
  return { ms: times[Math.floor(times.length / 2)], error: null };
}

function classifyLatency(name, ms, expected, alertAt) {
  if (ms === null) {
    report('FAIL', name, 'NO RESPONSE', `expected p50 < ${expected} ms`, 'Backend unreachable');
    return;
  }
  const v = `${ms.toFixed(1)} ms`;
  if (ms > alertAt) report('FAIL', name, v, `alert > ${alertAt} ms`, 'Investigate latency / DB / scrape');
  else if (ms > expected) report('WARN', name, v, `expected < ${expected} ms`, 'Drift; not yet alarming');
  else report('PASS', name, v, `< ${expected} ms`);
}

async function checkLatencies() {
  console.log('\n## API Latency (p50 over', SAMPLES, 'samples)\n');
  const cases = [
    { path: '/api/health', expected: 50, alert: 200 },
    { path: '/api/stats', expected: 100, alert: 500 },
    { path: '/api/products?limit=10', expected: 80, alert: 300 },
    { path: '/api/products?deals=true&limit=5', expected: 200, alert: 800 },
    { path: '/api/search?q=airpods', expected: 200, alert: 800 },
  ];
  for (const c of cases) {
    const { ms, error } = await timeRequest(c.path);
    if (error) {
      report('FAIL', c.path, 'ERR', `expected p50 < ${c.expected} ms`, error);
    } else {
      classifyLatency(c.path, ms, c.expected, c.alert);
    }
  }
}

async function checkProcessHealth() {
  console.log('\n## Process Health\n');
  let body;
  try {
    const res = await fetch(`${BACKEND_URL}/api/health`);
    if (res.status !== 200) {
      report('FAIL', 'health http status', String(res.status), 'expected 200', 'Health endpoint failing');
      return;
    }
    body = await res.json();
  } catch (err) {
    report('FAIL', 'health fetch', 'ERR', 'expected 200 + JSON', err?.message);
    return;
  }
  if (body?.status === 'healthy') {
    report('PASS', 'health.status', 'healthy', 'expected healthy');
  } else {
    report('FAIL', 'health.status', String(body?.status), 'expected healthy', 'See body.db for cause');
  }
  if (body?.db?.ok === true) {
    report('PASS', 'health.db.ok', 'true', 'expected true');
  } else {
    report('FAIL', 'health.db.ok', String(body?.db?.ok), 'expected true', 'Mongo unreachable');
  }
  // Marketplace metrics (if present)
  const metrics = body?.marketplaceMetrics || {};
  for (const [mp, m] of Object.entries(metrics)) {
    if (m.sampleCount === 0) continue;
    const rate = (m.successRate * 100).toFixed(0);
    if (m.successRate < 0.6) {
      report('FAIL', `marketplace.${mp}.successRate`, `${rate} %`, '≥ 80 % expected, < 60 % alerts',
        'Investigate WAF / extractor');
    } else if (m.successRate < 0.8) {
      report('WARN', `marketplace.${mp}.successRate`, `${rate} %`, 'expected ≥ 80 %');
    } else {
      report('PASS', `marketplace.${mp}.successRate`, `${rate} %`, '≥ 80 %');
    }
    const p95 = m.latencyMs?.p95;
    if (typeof p95 === 'number') {
      if (p95 > 5000) {
        report('FAIL', `marketplace.${mp}.p95`, `${p95} ms`, '< 5 s expected', 'WAF / captcha gate likely');
      } else if (p95 > 3000) {
        report('WARN', `marketplace.${mp}.p95`, `${p95} ms`, '< 3 s expected');
      } else {
        report('PASS', `marketplace.${mp}.p95`, `${p95} ms`, '< 3 s');
      }
    }
  }
}

async function checkBackOps(db) {
  console.log('\n## BackOps (Mongo collections)\n');
  const counts = {
    products: await db.collection('products').countDocuments(),
    refresh_pending: await db.collection('refresh_jobs').countDocuments({ status: 'pending' }),
    refresh_inflight: await db.collection('refresh_jobs').countDocuments({ status: 'inflight' }),
    refresh_completed: await db.collection('refresh_jobs').countDocuments({ status: 'completed' }),
    refresh_failed: await db.collection('refresh_jobs').countDocuments({ status: 'failed' }),
    search_cache: await db.collection('search_cache').countDocuments(),
  };
  // products: any > 0 is OK in dev; > 0 expected in prod
  if (counts.products === 0) {
    report('WARN', 'products', '0', '> 0 in steady state', 'Catalog empty; run discovery');
  } else {
    report('PASS', 'products', String(counts.products), '> 0');
  }
  // refresh_pending: < 50 expected, > 200 alerts
  if (counts.refresh_pending > 200) {
    report('FAIL', 'refresh_jobs.pending', String(counts.refresh_pending), '< 50 expected, > 200 alerts',
      'Worker stuck — check refreshWorker logs');
  } else if (counts.refresh_pending > 50) {
    report('WARN', 'refresh_jobs.pending', String(counts.refresh_pending), 'expected < 50');
  } else {
    report('PASS', 'refresh_jobs.pending', String(counts.refresh_pending), '< 50');
  }
  // inflight: > 50 alerts
  if (counts.refresh_inflight > 50) {
    report('FAIL', 'refresh_jobs.inflight', String(counts.refresh_inflight), '< 12 expected, > 50 alerts',
      'Stale claims — reclaimStuck not running');
  } else if (counts.refresh_inflight > 12) {
    report('WARN', 'refresh_jobs.inflight', String(counts.refresh_inflight), '< 12 expected');
  } else {
    report('PASS', 'refresh_jobs.inflight', String(counts.refresh_inflight), '≤ 12');
  }
  // failed rate
  const total = counts.refresh_completed + counts.refresh_failed;
  if (total > 0) {
    const failPct = (counts.refresh_failed / total) * 100;
    if (failPct > 20) {
      report('FAIL', 'refresh_jobs.failed%', `${failPct.toFixed(1)} %`, '< 5 % expected, > 20 % alerts',
        'Investigate hydrator failure modes');
    } else if (failPct > 5) {
      report('WARN', 'refresh_jobs.failed%', `${failPct.toFixed(1)} %`, '< 5 % expected');
    } else {
      report('PASS', 'refresh_jobs.failed%', `${failPct.toFixed(1)} %`, '< 5 %');
    }
  }
  // worker liveness — last sample within freshness budget
  const FRESH_MIN = 30; // minutes
  const ALERT_MIN = 120;
  const cutoffFresh = new Date(Date.now() - FRESH_MIN * 60 * 1000);
  const cutoffAlert = new Date(Date.now() - ALERT_MIN * 60 * 1000);
  const recentRows = await db.collection('products').aggregate([
    { $unwind: '$prices' },
    { $match: { 'prices.lastChecked': { $gte: cutoffFresh } } },
    { $count: 'n' },
  ]).toArray();
  const oldRows = await db.collection('products').aggregate([
    { $unwind: '$prices' },
    { $match: { 'prices.lastChecked': { $lt: cutoffAlert } } },
    { $count: 'n' },
  ]).toArray();
  const recentN = recentRows[0]?.n || 0;
  const oldN = oldRows[0]?.n || 0;
  if (recentN === 0) {
    report('FAIL', 'worker.liveness', `0 rows in last ${FRESH_MIN} min`,
      `≥ 1 expected within ${FRESH_MIN} min`, 'Worker silent — check refreshWorker.js');
  } else {
    report('PASS', 'worker.liveness', `${recentN} rows in last ${FRESH_MIN} min`, `≥ 1`);
  }
  if (oldN > recentN * 5 && oldN > 50) {
    report('WARN', 'worker.backlog', `${oldN} rows older than ${ALERT_MIN} min`,
      'large backlog vs recent throughput');
  }
}

async function checkExtractionAccuracy(db) {
  console.log('\n## Extraction accuracy (anti-hallucination)\n');

  // Aggregate shippingPriceSource distribution across available + restricted rows.
  const sourceCounts = await db.collection('products').aggregate([
    { $unwind: '$prices' },
    { $match: { 'prices.availabilityStatus': { $in: ['available', 'restricted'] } } },
    { $group: { _id: '$prices.shippingPriceSource', n: { $sum: 1 } } },
  ]).toArray();
  const totalAvail = sourceCounts.reduce((s, r) => s + r.n, 0);
  const byKey = Object.fromEntries(sourceCounts.map((r) => [r._id ?? 'null', r.n]));
  if (totalAvail === 0) {
    report('WARN', 'extraction.sample', '0 rows', 'expect > 0 in steady state', 'Catalog empty');
  } else {
    const confirmedPct = ((byKey.confirmed || 0) / totalAvail) * 100;
    const inferredPct = ((byKey.inferred || 0) / totalAvail) * 100;
    if (confirmedPct < 40) {
      report('FAIL', 'extraction.confirmed%', `${confirmedPct.toFixed(0)} %`, '≥ 60 % expected, < 40 % alerts',
        'Pattern A/B/C selectors regressed');
    } else if (confirmedPct < 60) {
      report('WARN', 'extraction.confirmed%', `${confirmedPct.toFixed(0)} %`, 'expected ≥ 60 %');
    } else {
      report('PASS', 'extraction.confirmed%', `${confirmedPct.toFixed(0)} %`, '≥ 60 %');
    }
    if (inferredPct > 30) {
      report('FAIL', 'extraction.inferred%', `${inferredPct.toFixed(0)} %`, '≤ 20 % expected, > 30 % alerts',
        'Pattern D firing too broadly');
    } else if (inferredPct > 20) {
      report('WARN', 'extraction.inferred%', `${inferredPct.toFixed(0)} %`, 'expected ≤ 20 %');
    } else {
      report('PASS', 'extraction.inferred%', `${inferredPct.toFixed(0)} %`, '≤ 20 %');
    }
  }

  // I9 / hallucination guard: inferred shipping must never carry a totalPrice.
  const inferredWithTotal = await db.collection('products').aggregate([
    { $unwind: '$prices' },
    { $match: { 'prices.shippingPriceSource': 'inferred', 'prices.totalPrice': { $ne: null } } },
    { $count: 'n' },
  ]).toArray();
  const inferredTotalN = inferredWithTotal[0]?.n || 0;
  if (inferredTotalN === 0) {
    report('PASS', 'I9.inferredShipWithTotal', '0', '== 0 (CRITICAL)');
  } else {
    report('FAIL', 'I9.inferredShipWithTotal', String(inferredTotalN), '== 0 (CRITICAL)',
      'Hallucination path active — see TRUTH_REGISTRY I9');
  }

  // I9 / verificationTier guard: estimated tiers must never carry a totalPrice.
  const estimatedTierWithTotal = await db.collection('products').aggregate([
    { $unwind: '$prices' },
    {
      $match: {
        'prices.verificationTier': { $in: ['marketplace-inferred', 'weight-tariff-estimated', 'crowdsourced-click'] },
        'prices.totalPrice': { $ne: null },
      },
    },
    { $count: 'n' },
  ]).toArray();
  const tierTotalN = estimatedTierWithTotal[0]?.n || 0;
  if (tierTotalN === 0) {
    report('PASS', 'I9.estimatedTierWithTotal', '0', '== 0 (CRITICAL)');
  } else {
    report('FAIL', 'I9.estimatedTierWithTotal', String(tierTotalN), '== 0 (CRITICAL)',
      'Estimates surfaced as delivered totals — see TRUTH_REGISTRY I9');
  }
}

async function checkSecurityHeaders() {
  console.log('\n## Network — security headers\n');
  let res;
  try {
    res = await fetch(`${BACKEND_URL}/api/health`);
  } catch (err) {
    report('FAIL', 'header probe', 'NO RESPONSE', 'expected 200', err?.message);
    return;
  }
  const required = [
    'strict-transport-security',
    'x-content-type-options',
    'x-frame-options',
    'referrer-policy',
    'content-security-policy',
  ];
  for (const h of required) {
    const v = res.headers.get(h);
    if (!v) {
      report('FAIL', `header: ${h}`, 'MISSING', 'expected set', 'Helmet config regression');
    } else {
      report('PASS', `header: ${h}`, v.length > 30 ? v.slice(0, 30) + '…' : v, 'present');
    }
  }
  const cors = res.headers.get('access-control-allow-origin');
  if (cors === '*' && process.env.NODE_ENV === 'production') {
    report('FAIL', 'CORS allow-origin', '*', 'must not be * in prod', 'Lock to FRONTEND_URL');
  } else if (cors) {
    report('PASS', 'CORS allow-origin', cors, 'set');
  }
}

async function main() {
  console.log(`Running BASELINES.md checks against ${BACKEND_URL}…`);
  await connectDatabase();
  const db = getDatabase();

  await checkProcessHealth();
  await checkLatencies();
  await checkBackOps(db);
  await checkExtractionAccuracy(db);
  await checkSecurityHeaders();

  await disconnectDatabase();

  console.log(`\n${GREEN}PASS:${RESET} ${results.pass}  ${YELLOW}WARN:${RESET} ${results.warn}  ${RED}FAIL:${RESET} ${results.fail}`);
  if (results.fail > 0) {
    console.log(`\n${RED}One or more baseline metrics in the alert band.${RESET}`);
    console.log(`See BASELINES.md for context and remediation.`);
    process.exit(1);
  }
  if (results.warn > 0) {
    console.log(`\n${YELLOW}Drift detected (warn band) — not failing, but watch this.${RESET}`);
  } else {
    console.log(`\n${GREEN}All baselines within expected band.${RESET}`);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error('Baseline checker crashed:', err);
  process.exit(2);
});
