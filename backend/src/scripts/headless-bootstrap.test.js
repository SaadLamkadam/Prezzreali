/**
 * Phase 1–4 Headless Worker Bootstrap tests.
 *
 * Verifies:
 *   - Worker lifecycle config defaults are FALSE (except scraperEnabled which
 *     defaults true but is gated by other flags in server.js).
 *   - The dry-run CLIs do not import any Amazon scraper or DB write path.
 *   - The dry-run scripts produce non-empty stdout and exit zero.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { getWorkerLifecycleConfig } from '../config/workerLifecycle.js';

const execFileP = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));

describe('worker lifecycle defaults', () => {
  it('all background workers are OFF by default in a clean env', () => {
    const env = {};
    const cfg = getWorkerLifecycleConfig(env);
    assert.equal(cfg.refreshWorkerEnabled, false);
    assert.equal(cfg.catalogCrawlerEnabled, false);
    assert.equal(cfg.priceAlertsEnabled, false);
    assert.equal(cfg.searchRefreshEnabled, false);
  });

  it('explicit SCRAPER_ENABLED=false disables scraping', () => {
    const cfg = getWorkerLifecycleConfig({ SCRAPER_ENABLED: 'false' });
    assert.equal(cfg.scraperEnabled, false);
  });

  it('SKIP_CRON=true disables cron', () => {
    const cfg = getWorkerLifecycleConfig({ SKIP_CRON: 'true' });
    assert.equal(cfg.cronDisabled, true);
  });
});

describe('dry-run CLI scripts', () => {
  it('catalog:bootstrap:dry has no import of any scraper, http client, or DB write', () => {
    const src = readFileSync(path.join(HERE, 'catalog-bootstrap-dry.js'), 'utf8');
    assert.ok(!/from ['"](?:got-scraping|axios|cheerio)['"]/.test(src), 'must not import scraping libs');
    assert.ok(!/amazonSession|amazonSearch|productHydrator/.test(src), 'must not import Amazon services');
    assert.ok(!/insertOne|updateOne|enqueue\(/.test(src), 'must not write DB or enqueue');
  });

  it('delivery:hydrate:dry has no import of any scraper, http client, or DB write', () => {
    const src = readFileSync(path.join(HERE, 'delivery-hydrate-dry.js'), 'utf8');
    assert.ok(!/from ['"](?:got-scraping|axios|cheerio)['"]/.test(src));
    assert.ok(!/amazonSession|amazonSearch|productHydrator/.test(src));
    assert.ok(!/insertOne|updateOne|enqueue\(/.test(src));
  });

  it('catalog:bootstrap:dry runs and prints a plan summary', async () => {
    const { stdout } = await execFileP(
      process.execPath,
      [path.join(HERE, 'catalog-bootstrap-dry.js')],
      { env: { ...process.env, SKIP_DB: 'true' }, timeout: 5000 },
    );
    assert.match(stdout, /DRY RUN/);
    assert.match(stdout, /No Amazon calls/);
    assert.match(stdout, /Total seed URLs/);
  });

  it('delivery:hydrate:dry runs and prints a plan summary', async () => {
    const { stdout } = await execFileP(
      process.execPath,
      [path.join(HERE, 'delivery-hydrate-dry.js')],
      { env: { ...process.env, SKIP_DB: 'true' }, timeout: 5000 },
    );
    assert.match(stdout, /DRY RUN/);
    assert.match(stdout, /No Amazon calls/);
    assert.match(stdout, /Total ASIN×marketplace jobs/);
  });
});

describe('public route hydration audit', () => {
  it('rehydrate route gates on REFRESH_WORKER_ENABLED + SCRAPER_ENABLED', () => {
    const src = readFileSync(
      path.join(HERE, '..', 'routes', 'products.js'),
      'utf8',
    );
    // The gate must be present in the rehydrate handler.
    assert.match(src, /lifecycle\.refreshWorkerEnabled/);
    assert.match(src, /lifecycle\.scraperEnabled/);
  });

  it('ingest route does not enqueue when worker disabled', () => {
    const src = readFileSync(
      path.join(HERE, '..', 'routes', 'products.js'),
      'utf8',
    );
    // The gate must wrap the enqueue block in /ingest.
    assert.match(
      src,
      /lifecycle\.refreshWorkerEnabled && lifecycle\.scraperEnabled/,
    );
  });
});

describe('server.js startup contract', () => {
  it('startServer awaits no DB connect before app.listen', () => {
    const src = readFileSync(path.join(HERE, '..', 'server.js'), 'utf8');
    // Slice out the body of startServer() and assert the listen call is the
    // first I/O we depend on. Anything that could hang Mongo lives in
    // bringUpInfrastructure (called via void after listen).
    const startBody = src.split('async function startServer()')[1] || '';
    const beforeListen = startBody.split('app.listen(PORT')[0];
    assert.ok(
      !/await\s+connectDatabase/.test(beforeListen),
      'startServer must not await connectDatabase before app.listen',
    );
    assert.ok(
      !/await\s+bringUpInfrastructure/.test(beforeListen),
      'startServer must not await bringUpInfrastructure before app.listen',
    );
  });

  it('worker bring-up is deferred to bringUpInfrastructure()', () => {
    const src = readFileSync(path.join(HERE, '..', 'server.js'), 'utf8');
    assert.match(src, /async function bringUpInfrastructure/);
    assert.match(src, /void bringUpInfrastructure\(\)\.catch/);
  });
});

describe('health route shape', () => {
  it('health route includes workerMode, commitHash, uptime', () => {
    const src = readFileSync(
      path.join(HERE, '..', 'routes', 'health.js'),
      'utf8',
    );
    assert.match(src, /workerMode:/);
    assert.match(src, /commitHash:/);
    assert.match(src, /uptime:/);
  });

  it('health route returns HTTP 200 even when DB is down (does not 503 from /)', () => {
    const src = readFileSync(
      path.join(HERE, '..', 'routes', 'health.js'),
      'utf8',
    );
    // The root route must always res.status(200) — DB status is in body.
    const rootBlock = src.split("router.get('/', async")[1] || '';
    const firstBlock = rootBlock.split('router.get(')[0];
    assert.ok(
      /res\.status\(200\)/.test(firstBlock),
      'GET /health must respond 200 regardless of DB',
    );
    assert.ok(
      !/res\.status\(503\)/.test(firstBlock),
      'GET /health must not return 503 (use /health/ready for readiness)',
    );
  });
});
