/**
 * Tests for the per-key concurrency helper used by the refresh worker.
 *
 * Invariant: for any key, no more than `cap` tasks are in flight at once.
 * Across distinct keys, concurrency is unbounded (so 4 marketplaces can run
 * in parallel even when each marketplace is sequential within itself).
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertMaltaEgress,
  getLastEgressCheck,
  runWithPerKeyCap,
  markRowVerificationFailed,
  checkPriceConsistency,
  passesAllVerificationGuards,
  buildHydrateOptions,
  maltaSuppressionForHydration,
  powerBankCheckMarker,
  clampRefreshBatchSize,
  shouldPrewarmAllMarketplaces,
} from './refreshWorker.js';

function makeFakeProductDb(product) {
  return {
    collection() {
      return {
        async findOne() {
          return product;
        },
      };
    },
  };
}

function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

describe('clampRefreshBatchSize', () => {
  it('enforces upper bound for scraper polling batch size', () => {
    assert.equal(clampRefreshBatchSize(64), 32);
    assert.equal(clampRefreshBatchSize(32), 32);
    assert.equal(clampRefreshBatchSize(4), 4);
    assert.equal(clampRefreshBatchSize(0), 1);
  });
});

describe('shouldPrewarmAllMarketplaces', () => {
  it('lets the user-only lane claim work without waiting on four marketplace sessions', () => {
    assert.equal(shouldPrewarmAllMarketplaces(true), false);
    assert.equal(shouldPrewarmAllMarketplaces(false), true);
  });
});

describe('buildHydrateOptions', () => {
  it('bypasses cached evidence for a forced user check', () => {
    const options = buildHydrateOptions(
      { mode: 'auto', force: true, reason: 'user_product_page_live_check' },
      { basePrice: 2414.01 },
    );

    assert.equal(options.skipCache, true);
    assert.equal(options.previousPrice, 2414.01);
    assert.equal(options.reason, 'user_product_page_live_check');
  });

  it('allows cache reuse for a normal background refresh', () => {
    const options = buildHydrateOptions(
      { mode: 'auto', force: false, reason: 'daily_refresh' },
      { basePrice: 99 },
    );

    assert.equal(options.skipCache, false);
  });
});

describe('maltaSuppressionForHydration', () => {
  it('suppresses a power bank after its single completed marketplace scrape', () => {
    const checkedAt = new Date('2026-07-22T12:00:00Z');
    assert.deepEqual(
      maltaSuppressionForHydration('Anker 20,000mAh Power Bank', 'no_malta_shipping', checkedAt),
      {
        maltaSuppressed: true,
        maltaSuppressedReason: 'power-bank-one-pass',
        suppressedAt: checkedAt,
      }
    );
  });

  it('suppresses a power bank regardless of the marketplace availability result', () => {
    for (const status of ['no_malta_shipping', 'hard_unavailable', 'restricted', 'available']) {
      const result = maltaSuppressionForHydration('Portable Powerbank 10,000mAh', status);
      assert.equal(result.maltaSuppressed, true, `status ${status} must disable the product after the one allowed scrape`);
      assert.equal(result.maltaSuppressedReason, 'power-bank-one-pass');
      assert.ok(result.suppressedAt instanceof Date);
    }
  });

  it('recognizes localized Amazon power-bank titles', () => {
    for (const title of [
      'Hama Power Pack 10000 mAh, externer Akku',
      'Caricatore portatile 20000mAh',
      'Chargeur portable USB-C',
      'Cargador portátil 10000mAh',
    ]) {
      assert.equal(maltaSuppressionForHydration(title, 'restricted').maltaSuppressed, true, title);
    }
  });

  it('preserves existing standalone-battery suppression', () => {
    const result = maltaSuppressionForHydration('Duracell AA Batteries 8 Pack', 'available');
    assert.equal(result.maltaSuppressed, true);
    assert.equal(result.maltaSuppressedReason, 'standalone-battery');
  });
});

describe('powerBankCheckMarker', () => {
  it('records each successfully scraped power-bank marketplace once', () => {
    const checkedAt = new Date('2026-07-22T12:00:00Z');
    assert.deepEqual(
      powerBankCheckMarker('Anker Power Bank 20,000mAh', 'IT', checkedAt),
      { 'powerBankMaltaChecks.IT': checkedAt },
    );
  });

  it('does not mark unrelated products or invalid marketplaces', () => {
    assert.deepEqual(powerBankCheckMarker('Apple iPhone 12', 'IT'), {});
    assert.deepEqual(powerBankCheckMarker('Anker Power Bank', 'UK'), {});
  });
});

describe('assertMaltaEgress', () => {
  it('checks geo through the configured Malta proxy', async () => {
    const original = process.env.MALTA_EGRESS_PROXY_URL;
    process.env.MALTA_EGRESS_PROXY_URL = 'http://127.0.0.1:1055';

    try {
      let options;
      await assertMaltaEgress({
        request: async (opts) => {
          options = opts;
          return { body: { country_code: 'MT', ip: '1.2.3.4' } };
        },
      });

      assert.equal(options.proxyUrl, 'http://127.0.0.1:1055');
      assert.equal(options.url, 'https://ipapi.co/json/');
    } finally {
      if (original === undefined) delete process.env.MALTA_EGRESS_PROXY_URL;
      else process.env.MALTA_EGRESS_PROXY_URL = original;
    }
  });

  it('does not exit the API process on an indeterminate geo-provider response', async () => {
    await assertMaltaEgress({
      request: async () => ({ body: { country_code: 'unknown', ip: null } }),
    });
  });

  it('does NOT crash the process when a proxy is set but egress is the wrong country', async () => {
    // The critical Webshare/Rota safety property: a mis-geo'd proxy must not
    // take the whole API (health, frontend) down — it should degrade + serve.
    const original = process.env.MALTA_EGRESS_PROXY_URL;
    process.env.MALTA_EGRESS_PROXY_URL = 'http://user:pass@p.webshare.io:80';
    try {
      await assertMaltaEgress({
        attempts: 2,
        request: async () => ({ body: { country_code: 'ES', ip: '5.6.7.8' } }),
      });
      const chk = getLastEgressCheck();
      assert.equal(chk.country, 'ES');
      assert.equal(chk.maltaConfirmed, false);
    } finally {
      if (original === undefined) delete process.env.MALTA_EGRESS_PROXY_URL;
      else process.env.MALTA_EGRESS_PROXY_URL = original;
    }
  });

  it('retries a rotating proxy and passes when a later attempt lands on Malta', async () => {
    const original = process.env.MALTA_EGRESS_PROXY_URL;
    process.env.MALTA_EGRESS_PROXY_URL = 'http://user:pass@p.webshare.io:80';
    try {
      let n = 0;
      await assertMaltaEgress({
        attempts: 3,
        request: async () => {
          n += 1;
          // First rotation lands on Italy, second on Malta.
          return { body: n < 2 ? { country_code: 'IT', ip: '9.9.9.9' } : { country_code: 'MT', ip: '1.2.3.4' } };
        },
      });
      const chk = getLastEgressCheck();
      assert.equal(chk.country, 'MT');
      assert.equal(chk.maltaConfirmed, true);
    } finally {
      if (original === undefined) delete process.env.MALTA_EGRESS_PROXY_URL;
      else process.env.MALTA_EGRESS_PROXY_URL = original;
    }
  });

  it('proceeds (no crash) when every attempt throws a network error', async () => {
    await assertMaltaEgress({
      attempts: 2,
      request: async () => { throw new Error('ECONNREFUSED'); },
    });
    assert.equal(getLastEgressCheck().maltaConfirmed, false);
  });

  it('cannot freeze worker startup when the geo request ignores its own timeout', async () => {
    const originalOverride = process.env.ALLOW_NON_MALTA_EGRESS;
    delete process.env.ALLOW_NON_MALTA_EGRESS;
    const startedAt = Date.now();

    try {
      await assertMaltaEgress({
        attempts: 1,
        timeoutMs: 10,
        request: async () => new Promise(() => {}),
      });
      assert.ok(Date.now() - startedAt < 250);
      assert.equal(getLastEgressCheck().source, 'check-failed');
    } finally {
      if (originalOverride === undefined) delete process.env.ALLOW_NON_MALTA_EGRESS;
      else process.env.ALLOW_NON_MALTA_EGRESS = originalOverride;
    }
  });
});

describe('runWithPerKeyCap', () => {
  it('runs tasks across keys in parallel (cap does not serialize across keys)', async () => {
    const inFlightByKey = new Map();
    const peakByKey = new Map();
    const tasks = [];
    const gate = deferred();

    for (const key of ['DE', 'IT', 'FR', 'ES']) {
      tasks.push({
        key,
        run: async () => {
          inFlightByKey.set(key, (inFlightByKey.get(key) || 0) + 1);
          peakByKey.set(key, Math.max(peakByKey.get(key) || 0, inFlightByKey.get(key)));
          await gate.promise;
          inFlightByKey.set(key, inFlightByKey.get(key) - 1);
        },
      });
    }

    const run = runWithPerKeyCap(tasks, 2);
    // Yield so all 4 tasks have a chance to start.
    await Promise.resolve();
    await Promise.resolve();

    // All 4 tasks (one per key) should be in flight simultaneously.
    const totalInFlight = Array.from(inFlightByKey.values()).reduce((a, b) => a + b, 0);
    assert.equal(totalInFlight, 4, 'all 4 keys should be in flight in parallel');

    gate.resolve();
    await run;
  });

  it('runs DE and IT jobs in parallel while serialising each marketplace at cap=1', async () => {
    const order = [];
    const fakeJobs = [
      { _id: 1, marketplace: 'DE' },
      { _id: 2, marketplace: 'IT' },
      { _id: 3, marketplace: 'DE' },
      { _id: 4, marketplace: 'IT' },
    ];

    await runWithPerKeyCap(
      fakeJobs.map((job) => ({
        key: job.marketplace,
        run: async () => {
          order.push({ id: job._id, marketplace: job.marketplace, ts: Date.now() });
          await new Promise((resolve) => setTimeout(resolve, 50));
        },
      })),
      1
    );

    const deJobs = order.filter((event) => event.marketplace === 'DE');
    assert.ok(
      deJobs[1].ts >= deJobs[0].ts + 40,
      'DE jobs must run serially within the marketplace'
    );

    const itStart = order.find((event) => event.id === 2).ts;
    const deStart = order.find((event) => event.id === 1).ts;
    assert.ok(
      Math.abs(itStart - deStart) < 20,
      'IT and DE first jobs should start nearly simultaneously'
    );
  });

  it('serialises within a single key when cap=1', async () => {
    let inFlight = 0;
    let peak = 0;
    const tasks = Array.from({ length: 5 }, () => ({
      key: 'DE',
      run: async () => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((r) => setImmediate(r));
        inFlight -= 1;
      },
    }));

    await runWithPerKeyCap(tasks, 1);
    assert.equal(peak, 1, 'cap=1 must never exceed 1 concurrent task per key');
  });

  it('caps a single key at exactly `cap` concurrent runs even with many tasks queued', async () => {
    let inFlight = 0;
    let peak = 0;
    const tasks = Array.from({ length: 10 }, () => ({
      key: 'DE',
      run: async () => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((r) => setImmediate(r));
        inFlight -= 1;
      },
    }));

    await runWithPerKeyCap(tasks, 2);
    assert.equal(peak, 2, 'cap=2 must allow 2 concurrent and never more');
  });

  it('completes successfully with an empty task list', async () => {
    await runWithPerKeyCap([], 2);
    assert.ok(true);
  });

  it('runs at most `min(cap, groupSize)` workers per group (does not over-fork)', async () => {
    // Bug guard: a naive implementation that always spawns `cap` workers
    // would create a stuck idle worker for a single-task group.
    const tasks = [
      { key: 'DE', run: async () => {} },
      { key: 'IT', run: async () => {} },
    ];
    await runWithPerKeyCap(tasks, 5);
    assert.ok(true);
  });
});

/**
 * Regression: pre-fix, a hydration job that exhausted retries was marked
 * `failed_terminal` in refresh_jobs but the matching product row stayed
 * at `needsHydration: true` forever. The UI then showed "Delivery
 * unconfirmed" indefinitely on rows where Amazon would have delivered
 * fine — we just couldn't reach the page (captcha, WAF, network).
 *
 * markRowVerificationFailed flips the row to `needsHydration: false`
 * with source='verification-failed', which moves the UI into the
 * honest "Shipping not stated" state.
 */
function makeFakeDb() {
  const calls = [];
  return {
    calls,
    collection() {
      return {
        async updateOne(filter, update) {
          calls.push({ filter, update });
        },
      };
    },
  };
}

describe('markRowVerificationFailed', () => {
  it('flips needsHydration to false and stamps verification-failed source', async () => {
    const db = makeFakeDb();
    await markRowVerificationFailed('B0TEST123', 'DE', { db });

    assert.equal(db.calls.length, 1);
    const { filter, update } = db.calls[0];
    assert.deepEqual(filter, { asin: 'B0TEST123', 'prices.marketplace': 'DE' });
    assert.equal(update.$set['prices.$.needsHydration'], false);
    assert.equal(update.$set['prices.$.source'], 'verification-failed');
    // Price-truth G1: a FAILED verification never bumps lastChecked — the
    // stale price must keep its honest age, not render as "just updated".
    assert.equal(update.$set['prices.$.lastChecked'], undefined);
    assert.ok(update.$set['prices.$.lastVerificationAttempt'] instanceof Date);
    assert.deepEqual(update.$currentDate, { updatedAt: true });
  });

  it('targets exactly the right marketplace row (positional $ operator)', async () => {
    const db = makeFakeDb();
    await markRowVerificationFailed('B0TEST123', 'IT', { db });
    const { filter } = db.calls[0];
    // The filter MUST match prices.marketplace so the positional operator
    // updates only the IT row, never DE/FR/ES.
    assert.equal(filter['prices.marketplace'], 'IT');
  });
});

describe('checkPriceConsistency', () => {
  it('flags a 100% deviation against 2 confirmed other-market prices', async () => {
    const prior = process.env.SKIP_DB;
    delete process.env.SKIP_DB;
    try {
      const now = new Date();
      const product = {
        asin: 'B0TEST00001',
        prices: [
          { marketplace: 'IT', basePrice: 100, lastChecked: now },
          { marketplace: 'FR', basePrice: 100, lastChecked: now },
          { marketplace: 'ES', basePrice: 100, lastChecked: now },
        ],
      };
      const db = makeFakeProductDb(product);
      const result = await checkPriceConsistency({
        asin: 'B0TEST00001',
        marketplace: 'DE',
        newBasePrice: 200,
        db,
      });
      assert.ok(result, 'expected a warning to be returned');
      assert.equal(result.status, 'price_consistency_fail');
      assert.equal(result.medianOtherMarkets, 100);
      assert.equal(result.deviationPct, 100);
    } finally {
      if (prior !== undefined) process.env.SKIP_DB = prior;
    }
  });

  it('returns null for a 20% deviation (within tolerance)', async () => {
    const prior = process.env.SKIP_DB;
    delete process.env.SKIP_DB;
    try {
      const now = new Date();
      const product = {
        asin: 'B0TEST00002',
        prices: [
          { marketplace: 'IT', basePrice: 100, lastChecked: now },
          { marketplace: 'FR', basePrice: 100, lastChecked: now },
        ],
      };
      const db = makeFakeProductDb(product);
      const result = await checkPriceConsistency({
        asin: 'B0TEST00002',
        marketplace: 'DE',
        newBasePrice: 120,
        db,
      });
      assert.equal(result, null);
    } finally {
      if (prior !== undefined) process.env.SKIP_DB = prior;
    }
  });

  it('returns null when fewer than 2 comparable markets exist and no own-marketplace row', async () => {
    const prior = process.env.SKIP_DB;
    delete process.env.SKIP_DB;
    try {
      const product = {
        asin: 'B0TEST00003',
        prices: [
          { marketplace: 'IT', basePrice: 100, lastChecked: new Date() },
        ],
      };
      const db = makeFakeProductDb(product);
      const result = await checkPriceConsistency({
        asin: 'B0TEST00003',
        marketplace: 'DE',
        newBasePrice: 999,
        db,
      });
      assert.equal(result, null);
    } finally {
      if (prior !== undefined) process.env.SKIP_DB = prior;
    }
  });

  it('historical guard: flags >50% deviation against own previous price when <2 siblings', async () => {
    const prior = process.env.SKIP_DB;
    delete process.env.SKIP_DB;
    try {
      const product = {
        asin: 'B0HIST00001',
        prices: [
          { marketplace: 'DE', basePrice: 100 },
        ],
      };
      const db = makeFakeProductDb(product);
      const result = await checkPriceConsistency({
        asin: 'B0HIST00001',
        marketplace: 'DE',
        newBasePrice: 25,
        db,
      });
      assert.ok(result, 'expected historical_consistency_fail');
      assert.equal(result.status, 'historical_consistency_fail');
      assert.equal(result.singleMarketplace, true);
      assert.equal(result.previousPrice, 100);
      assert.equal(result.deviationPct, 75);
    } finally {
      if (prior !== undefined) process.env.SKIP_DB = prior;
    }
  });

  it('historical guard: returns null for <=50% deviation when <2 siblings', async () => {
    const prior = process.env.SKIP_DB;
    delete process.env.SKIP_DB;
    try {
      const product = {
        asin: 'B0HIST00002',
        prices: [
          { marketplace: 'ES', basePrice: 200 },
        ],
      };
      const db = makeFakeProductDb(product);
      const result = await checkPriceConsistency({
        asin: 'B0HIST00002',
        marketplace: 'ES',
        newBasePrice: 220,
        db,
      });
      assert.equal(result, null);
    } finally {
      if (prior !== undefined) process.env.SKIP_DB = prior;
    }
  });

  it('returns null when SKIP_DB=true (test mode)', async () => {
    const prior = process.env.SKIP_DB;
    process.env.SKIP_DB = 'true';
    try {
      const result = await checkPriceConsistency({
        asin: 'B0TEST00004',
        marketplace: 'DE',
        newBasePrice: 200,
        db: makeFakeProductDb(null),
      });
      assert.equal(result, null);
    } finally {
      if (prior === undefined) delete process.env.SKIP_DB;
      else process.env.SKIP_DB = prior;
    }
  });

  it('excludes rows flagged needsReverification', async () => {
    const prior = process.env.SKIP_DB;
    delete process.env.SKIP_DB;
    try {
      const now = new Date();
      const product = {
        asin: 'B0TEST00005',
        prices: [
          { marketplace: 'IT', basePrice: 100, lastChecked: now, needsReverification: true },
          { marketplace: 'FR', basePrice: 100, lastChecked: now, needsReverification: true },
        ],
      };
      const db = makeFakeProductDb(product);
      const result = await checkPriceConsistency({
        asin: 'B0TEST00005',
        marketplace: 'DE',
        newBasePrice: 999,
        db,
      });
      assert.equal(result, null);
    } finally {
      if (prior !== undefined) process.env.SKIP_DB = prior;
    }
  });
});

describe('passesAllVerificationGuards', () => {
  const SANE = {
    basePrice: 19.99,
    shippingPriceSource: 'confirmed',
  };

  it('returns true for a sane confirmed row', () => {
    assert.equal(passesAllVerificationGuards(SANE), true);
  });

  it('returns true for cart-simulated shipping', () => {
    assert.equal(
      passesAllVerificationGuards({ ...SANE, shippingPriceSource: 'cart-simulated' }),
      true
    );
  });

  it('returns false when needsReverification is true', () => {
    assert.equal(
      passesAllVerificationGuards({ ...SANE, needsReverification: true }),
      false
    );
  });

  it('returns false when basePrice is null', () => {
    assert.equal(
      passesAllVerificationGuards({ ...SANE, basePrice: null }),
      false
    );
  });

  it('returns false when basePrice is zero or negative', () => {
    assert.equal(passesAllVerificationGuards({ ...SANE, basePrice: 0 }), false);
    assert.equal(passesAllVerificationGuards({ ...SANE, basePrice: -1 }), false);
  });

  it('returns false when shipping is unconfirmed', () => {
    assert.equal(
      passesAllVerificationGuards({ ...SANE, shippingPriceSource: 'estimated' }),
      false
    );
    assert.equal(
      passesAllVerificationGuards({ ...SANE, shippingPriceSource: 'missing' }),
      false
    );
    assert.equal(
      passesAllVerificationGuards({ ...SANE, shippingPriceSource: null }),
      false
    );
  });

  it('returns false when verificationTier is suspect (Guard 4 downgrade)', () => {
    assert.equal(
      passesAllVerificationGuards({ ...SANE, verificationTier: 'suspect' }),
      false
    );
  });

  it('returns false for a partial success (basePrice ok, shipping missing)', () => {
    assert.equal(
      passesAllVerificationGuards({ basePrice: 10, shippingPriceSource: 'missing' }),
      false
    );
  });

  it('returns false for null/undefined input', () => {
    assert.equal(passesAllVerificationGuards(null), false);
    assert.equal(passesAllVerificationGuards(undefined), false);
  });
});
