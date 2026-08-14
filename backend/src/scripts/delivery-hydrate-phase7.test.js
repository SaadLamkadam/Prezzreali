/**
 * Phase 7 — controlled hydration prep tests.
 *
 * Covers:
 *   - delivery:hydrate:dry plans exactly 1 ASIN × 1 marketplace
 *   - delivery:hydrate:dry imports no scraper / writes no snapshots
 *   - delivery:hydrate:once fails closed when any required env flag is missing
 *   - delivery:hydrate:once with all flags present + cap=1 plans exactly one
 *     ASIN × one marketplace via the injected hydrator (no real scrape)
 *   - failed live hydration preserves prior lastConfirmed
 *   - confirmed live hydration demotes prior lastConfirmed
 *   - public routes do not import the live hydrator entry / bindings
 *   - server.js bring-up calls ensureOfferSnapshotIndexes exactly once,
 *     and /health surfaces the snapshotIndexStatus field
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  planSingleHydrationJob,
} from './delivery-hydrate-dry.js';
import {
  validateHydrateOnceEnv,
  runHydrateOnce,
} from './delivery-hydrate-once.js';
import {
  writeOfferSnapshotAttempt,
  writeConfirmedOfferSnapshot,
  getLastConfirmedSnapshot,
  getLatestAttempt,
  OFFER_SNAPSHOT_COLLECTION,
} from '../services/offerSnapshotStore.js';
import {
  setSnapshotIndexStatus,
  getSnapshotIndexStatus,
  _resetSnapshotIndexStatusForTests,
  getSnapshotIndexInvocationCount,
} from '../state/snapshotIndexStatus.js';

const execFileP = promisify(execFile);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');

// ───────────── Fake Mongo (offer_snapshots only) ─────────────────────────────
function makeFakeDb() {
  const collections = { [OFFER_SNAPSHOT_COLLECTION]: [] };
  function matches(doc, filter) {
    if (!filter) return true;
    for (const k of Object.keys(filter)) {
      const v = filter[k];
      if (k === '$or' && Array.isArray(v)) {
        if (!v.some((sub) => matches(doc, sub))) return false;
        continue;
      }
      if (doc[k] !== v) return false;
    }
    return true;
  }
  function collection(name) {
    if (!(name in collections)) collections[name] = [];
    const data = collections[name];
    return {
      async findOne(filter) {
        return data.find((d) => matches(d, filter)) || null;
      },
      async insertOne(doc) {
        data.push({ ...doc });
        return { acknowledged: true };
      },
      async updateMany(filter, update) {
        let n = 0;
        for (let i = 0; i < data.length; i++) {
          if (matches(data[i], filter)) {
            if (update.$set) data[i] = { ...data[i], ...update.$set };
            n++;
          }
        }
        return { acknowledged: true, modifiedCount: n };
      },
      find(filter) {
        const matched = data.filter((d) => matches(d, filter || {}));
        return { async toArray() { return matched.map((m) => ({ ...m })); } };
      },
      async createIndex() { return 'ok'; },
    };
  }
  return { db: { collection }, collections };
}

function baseSnapshot(overrides = {}) {
  return {
    asin: 'B00TEST0001',
    marketplace: 'amazon.de',
    productTitle: 'Test product',
    imageUrl: null,
    productUrl: null,
    itemPrice: 100,
    shippingPrice: 10,
    totalDeliveredPrice: 110,
    currency: 'EUR',
    availability: 'AVAILABLE',
    deliveryStatus: 'CONFIRMED',
    confidence: 'CONFIRMED_TOTAL',
    sourceMethod: 'PRODUCT_PAGE_TEXT',
    checkedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 86400000).toISOString(),
    evidenceText: null,
    failureReason: null,
    scrapeAttemptId: 'attempt-1',
    ...overrides,
  };
}

// ─────────────────────── 1. dry-run planner ────────────────────────────────
describe('delivery:hydrate:dry — planner', () => {
  it('selects exactly 1 ASIN × 1 marketplace from a queued catalog', () => {
    const catalogRows = [
      {
        asin: 'B00ASIN0001',
        catalogStatus: 'QUEUED_FOR_HYDRATION',
        prices: [
          { marketplace: 'DE', needsHydration: true },
          { marketplace: 'IT', needsHydration: true },
        ],
      },
      {
        asin: 'B00ASIN0002',
        catalogStatus: 'QUEUED_FOR_HYDRATION',
        prices: [{ marketplace: 'FR', needsHydration: true }],
      },
    ];
    const plan = planSingleHydrationJob({ catalogRows, env: {}, cap: 1 });
    assert.equal(plan.totalQueued, 2);
    assert.equal(plan.eligibleCount, 2);
    assert.ok(plan.selected, 'must select one job');
    assert.equal(plan.selected.asin, 'B00ASIN0001');
    assert.equal(plan.selected.marketplace, 'DE');
    assert.equal(plan.selectedDomain, 'amazon.de');
    assert.equal(plan.wouldCallAmazon, false);
    assert.equal(plan.wouldWrite, false);
  });

  it('honors operator-pinned ASIN and marketplace', () => {
    const catalogRows = [
      {
        asin: 'B00ASIN0001',
        catalogStatus: 'QUEUED_FOR_HYDRATION',
        prices: [
          { marketplace: 'DE', needsHydration: true },
          { marketplace: 'IT', needsHydration: true },
        ],
      },
    ];
    const plan = planSingleHydrationJob({
      catalogRows,
      env: {
        HYDRATION_SINGLE_ASIN: 'B00ASIN0001',
        HYDRATION_SINGLE_MARKETPLACE: 'IT',
      },
      cap: 1,
    });
    assert.equal(plan.selected.asin, 'B00ASIN0001');
    assert.equal(plan.selected.marketplace, 'IT');
    assert.match(plan.reasonSelected, /pinned/);
  });

  it('counts skip reasons (NOT_QUEUED, NO_PENDING_MARKETPLACES)', () => {
    const catalogRows = [
      { asin: 'B00ACTV0000', catalogStatus: 'ACTIVE', prices: [] },
      {
        asin: 'B00DONE0000',
        catalogStatus: 'QUEUED_FOR_HYDRATION',
        prices: [{ marketplace: 'DE', needsHydration: false }],
      },
    ];
    const plan = planSingleHydrationJob({ catalogRows, env: {}, cap: 1 });
    assert.equal(plan.eligibleCount, 0);
    assert.equal(plan.skipped.NOT_QUEUED, 1);
    assert.equal(plan.skipped.NO_PENDING_MARKETPLACES, 1);
    assert.equal(plan.selected, null);
  });

  it('CLI runs and reports zero Amazon calls + zero writes', async () => {
    const { stdout } = await execFileP(
      process.execPath,
      [path.join(HERE, 'delivery-hydrate-dry.js')],
      { env: { ...process.env, SKIP_DB: 'true' }, timeout: 5000 },
    );
    assert.match(stdout, /DRY RUN/);
    assert.match(stdout, /No Amazon calls/);
    assert.match(stdout, /wouldCallAmazon:\s+false/);
    assert.match(stdout, /wouldWrite:\s+false/);
  });

  it('dry-run script imports zero scraper modules and writes zero snapshots', () => {
    const src = readFileSync(
      path.join(HERE, 'delivery-hydrate-dry.js'),
      'utf8',
    );
    assert.ok(!/from\s+['"](?:got-scraping|axios|cheerio|node-fetch|undici)['"]/.test(src));
    assert.ok(!/amazonSession|amazonSearch|productHydrator|amazon-resolver/.test(src));
    assert.ok(!/writeOfferSnapshotAttempt|writeConfirmedOfferSnapshot/.test(src));
    assert.ok(!/insertOne|updateOne|enqueue\(/.test(src));
  });
});

// ─────────────────────── 2. once: fail-closed env validation ───────────────
describe('delivery:hydrate:once — fail-closed env validation', () => {
  function fullEnv(overrides = {}) {
    return {
      SCRAPER_ENABLED: 'true',
      DELIVERY_HYDRATION_ENABLED: 'true',
      HYDRATION_SINGLE_ASIN: 'B0123ABCDE',
      HYDRATION_SINGLE_MARKETPLACE: 'DE',
      HYDRATION_MAX_JOBS: '1',
      HYDRATION_REQUIRE_OPERATOR_ACK: 'true',
      ...overrides,
    };
  }

  it('full env passes validation', () => {
    const r = validateHydrateOnceEnv(fullEnv());
    assert.equal(r.ok, true);
    assert.equal(r.asin, 'B0123ABCDE');
    assert.equal(r.marketplaceDomain, 'amazon.de');
  });

  for (const flag of [
    'SCRAPER_ENABLED',
    'DELIVERY_HYDRATION_ENABLED',
    'HYDRATION_SINGLE_ASIN',
    'HYDRATION_SINGLE_MARKETPLACE',
    'HYDRATION_MAX_JOBS',
    'HYDRATION_REQUIRE_OPERATOR_ACK',
  ]) {
    it(`fails closed when ${flag} is missing`, () => {
      const env = fullEnv();
      delete env[flag];
      const r = validateHydrateOnceEnv(env);
      assert.equal(r.ok, false);
      assert.match(r.error || '', new RegExp(flag));
    });
  }

  it('fails closed when ASIN format is invalid', () => {
    const r = validateHydrateOnceEnv(fullEnv({ HYDRATION_SINGLE_ASIN: 'not-an-asin' }));
    assert.equal(r.ok, false);
    assert.match(r.error, /HYDRATION_SINGLE_ASIN invalid/);
  });

  it('fails closed when marketplace code is invalid', () => {
    const r = validateHydrateOnceEnv(fullEnv({ HYDRATION_SINGLE_MARKETPLACE: 'UK' }));
    assert.equal(r.ok, false);
    assert.match(r.error, /HYDRATION_SINGLE_MARKETPLACE invalid/);
  });

  it('CLI exits 2 when env is missing — no Amazon call, no DB write', async () => {
    let exitCode = null;
    try {
      await execFileP(
        process.execPath,
        [path.join(HERE, 'delivery-hydrate-once.js')],
        { env: { SKIP_DB: 'true', PATH: process.env.PATH }, timeout: 5000 },
      );
    } catch (err) {
      exitCode = err.code;
      assert.match(err.stderr || '', /REFUSED|fail-closed|Missing/i);
    }
    assert.equal(exitCode, 2);
  });
});

// ─────────────────────── 3. once: live core via injected hydrator ──────────
describe('delivery:hydrate:once — runHydrateOnce core (mocked scraper)', () => {
  function fullEnv(overrides = {}) {
    return {
      SCRAPER_ENABLED: 'true',
      DELIVERY_HYDRATION_ENABLED: 'true',
      HYDRATION_SINGLE_ASIN: 'B00TST0001',
      HYDRATION_SINGLE_MARKETPLACE: 'DE',
      HYDRATION_MAX_JOBS: '1',
      HYDRATION_REQUIRE_OPERATOR_ACK: 'true',
      ...overrides,
    };
  }

  it('plans exactly one ASIN × one marketplace via injected hydrator', async () => {
    const { db } = makeFakeDb();
    let calls = 0;
    const hydrate = async (input) => {
      calls += 1;
      assert.equal(input.asin, 'B00TST0001');
      assert.equal(input.marketplaceDomain, 'amazon.de');
      return baseSnapshot({ asin: input.asin, marketplace: input.marketplaceDomain });
    };
    const result = await runHydrateOnce({
      env: fullEnv(),
      db,
      hydrate,
      writeAttempt: writeOfferSnapshotAttempt,
    });
    assert.equal(calls, 1);
    assert.equal(result.written.asin, 'B00TST0001');
    assert.equal(result.written.marketplace, 'amazon.de');
    assert.equal(result.written.isLastConfirmed, true);
  });

  it('failed live hydration preserves prior lastConfirmed', async () => {
    const { db } = makeFakeDb();
    // Seed prior confirmed.
    await writeConfirmedOfferSnapshot(db, baseSnapshot({ scrapeAttemptId: 'good' }));
    // Mock scraper returns parser-failed snapshot.
    const hydrate = async () =>
      baseSnapshot({
        scrapeAttemptId: 'bad',
        confidence: 'PARSER_FAILED',
        deliveryStatus: 'FAILED',
        itemPrice: null,
        shippingPrice: null,
        totalDeliveredPrice: null,
        failureReason: 'LOCALE_PATTERN_MISS',
      });
    await runHydrateOnce({
      env: fullEnv(),
      db,
      hydrate,
      writeAttempt: writeOfferSnapshotAttempt,
    });
    const confirmed = await getLastConfirmedSnapshot(db, 'B00TEST0001', 'amazon.de');
    const latest = await getLatestAttempt(db, 'B00TEST0001', 'amazon.de');
    assert.ok(confirmed, 'prior confirmed must survive');
    assert.equal(confirmed.scrapeAttemptId, 'good');
    assert.equal(latest.scrapeAttemptId, 'bad');
    assert.equal(latest.confidence, 'PARSER_FAILED');
  });

  it('confirmed live hydration demotes prior lastConfirmed', async () => {
    const { db } = makeFakeDb();
    await writeConfirmedOfferSnapshot(db, baseSnapshot({ scrapeAttemptId: 'old', totalDeliveredPrice: 110 }));
    const hydrate = async () =>
      baseSnapshot({ scrapeAttemptId: 'new', totalDeliveredPrice: 95 });
    await runHydrateOnce({
      env: fullEnv(),
      db,
      hydrate,
      writeAttempt: writeOfferSnapshotAttempt,
    });
    const confirmed = await getLastConfirmedSnapshot(db, 'B00TEST0001', 'amazon.de');
    assert.equal(confirmed.scrapeAttemptId, 'new');
    assert.equal(confirmed.totalDeliveredPrice, 95);
  });

  it('refuses to run when env is invalid (no scraper invocation)', async () => {
    const { db } = makeFakeDb();
    let scraperCalls = 0;
    const hydrate = async () => {
      scraperCalls += 1;
      return baseSnapshot();
    };
    await assert.rejects(
      runHydrateOnce({
        env: { /* empty */ },
        db,
        hydrate,
        writeAttempt: writeOfferSnapshotAttempt,
      }),
      /Missing\/invalid env flags/,
    );
    assert.equal(scraperCalls, 0);
  });
});

// ─────────────────────── 4. import-surface audit ──────────────────────────
function listFilesRecursive(dir) {
  const out = [];
  function walk(d) {
    for (const name of readdirSync(d)) {
      const p = path.join(d, name);
      const s = statSync(p);
      if (s.isDirectory()) walk(p);
      else out.push(p);
    }
  }
  walk(dir);
  return out;
}

describe('Phase 7 import-surface audit', () => {
  it('no public route imports the live hydrator entry or bindings', () => {
    const routesDir = path.join(ROOT, 'backend/src/routes');
    const files = listFilesRecursive(routesDir).filter(
      (p) => p.endsWith('.js') && !p.endsWith('.test.js'),
    );
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      assert.ok(
        !/delivery-hydrate-once|delivery-hydrate-bindings/.test(src),
        `${f} must not import the live hydrator scaffold`,
      );
      assert.ok(
        !/runHydrateOnce|hydrateSingleOffer/.test(src),
        `${f} must not invoke live hydrator functions`,
      );
    }
  });

  it('bindings stub is the only file referencing the live hydrator scrape boundary', () => {
    const bindingsSrc = readFileSync(
      path.join(HERE, 'delivery-hydrate-bindings.js'),
      'utf8',
    );
    assert.match(bindingsSrc, /hydrateSingleOffer/);
  });

  it('delivery-hydrate-once imports bindings only via dynamic import (after env validation)', () => {
    const src = readFileSync(
      path.join(HERE, 'delivery-hydrate-once.js'),
      'utf8',
    );
    // No top-level static import of the bindings file.
    assert.ok(
      !/^import .*delivery-hydrate-bindings/m.test(src),
      'bindings must not be statically imported',
    );
    assert.match(src, /await import\(\s*['"][^'"]*delivery-hydrate-bindings/);
  });
});

// ─────────────────────── 5. server.js bring-up + /health ──────────────────
describe('server.js bring-up — ensureOfferSnapshotIndexes lifecycle', () => {
  it('snapshotIndexStatus state module starts as pending', () => {
    _resetSnapshotIndexStatusForTests();
    assert.deepEqual(getSnapshotIndexStatus(), { state: 'pending' });
    assert.equal(getSnapshotIndexInvocationCount(), 0);
  });

  it('records ok exactly once on success', () => {
    _resetSnapshotIndexStatusForTests();
    setSnapshotIndexStatus({ state: 'ok', attemptedAt: '2024-01-01T00:00:00Z' });
    assert.equal(getSnapshotIndexStatus().state, 'ok');
    assert.equal(getSnapshotIndexInvocationCount(), 1);
  });

  it('records failed without crashing — counts as one invocation', () => {
    _resetSnapshotIndexStatusForTests();
    setSnapshotIndexStatus({ state: 'failed', attemptedAt: 'x', error: 'boom' });
    assert.equal(getSnapshotIndexStatus().state, 'failed');
    assert.equal(getSnapshotIndexInvocationCount(), 1);
  });

  it('server.js calls ensureOfferSnapshotIndexes via dynamic import in bringUpInfrastructure', () => {
    const src = readFileSync(path.join(ROOT, 'backend/src/server.js'), 'utf8');
    assert.match(src, /ensureOfferSnapshotIndexes/);
    // Must be a dynamic import (Phase 6 audit forbids top-level import).
    assert.ok(
      !/^import\s+\{[^}]*ensureOfferSnapshotIndexes[^}]*\}\s+from/m.test(src),
      'must not statically import ensureOfferSnapshotIndexes',
    );
    assert.match(src, /await import\(\s*['"][^'"]*offerSnapshotStore/);
    // Must be wrapped in try/catch — failure must not crash bring-up.
    assert.match(src, /setSnapshotIndexStatus\(\{\s*state:\s*'failed'/);
  });

  it('/health surfaces snapshotIndexStatus field', () => {
    const src = readFileSync(
      path.join(ROOT, 'backend/src/routes/health.js'),
      'utf8',
    );
    assert.match(src, /snapshotIndexStatus:\s*getSnapshotIndexStatus/);
  });

  it('/health remains 200 even on snapshot index failure (route does not gate on it)', () => {
    const src = readFileSync(
      path.join(ROOT, 'backend/src/routes/health.js'),
      'utf8',
    );
    // The root handler unconditionally returns 200.
    const rootBlock = src.split("router.get('/', async")[1] || '';
    const firstBlock = rootBlock.split('router.get(')[0];
    assert.match(firstBlock, /res\.status\(200\)/);
    assert.ok(!/res\.status\(503\)/.test(firstBlock));
  });
});
