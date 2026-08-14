/**
 * Tests for learnedSchedule — aggregator, multiplier, lookup, persistence.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  aggregateHourlyRollups,
  computeDelayMultiplier,
  getDelayMultiplier,
  writeScheduleHints,
  readScheduleHints,
  SCHEDULE_HINTS_COLLECTION,
  DEFAULT_MIN_OBSERVATIONS,
  DEFAULT_TARGET_SUCCESS_RATE,
  MAX_DELAY_MULTIPLIER,
} from './learnedSchedule.js';

// ─── fake db ─────────────────────────────────────────────────────────────
function makeFakeDb({ shouldFail = false } = {}) {
  const collections = { [SCHEDULE_HINTS_COLLECTION]: [] };
  function matches(doc, filter) {
    for (const k of Object.keys(filter || {})) if (doc[k] !== filter[k]) return false;
    return true;
  }
  return {
    collection(name) {
      if (!(name in collections)) collections[name] = [];
      const data = collections[name];
      return {
        async deleteMany(filter) {
          if (shouldFail) throw new Error('mongo down');
          if (!filter || Object.keys(filter).length === 0) {
            data.length = 0;
          } else {
            for (let i = data.length - 1; i >= 0; i--) {
              if (matches(data[i], filter)) data.splice(i, 1);
            }
          }
          return {};
        },
        async insertMany(docs) {
          if (shouldFail) throw new Error('mongo down');
          data.push(...docs);
          return { insertedCount: docs.length };
        },
        find(filter) {
          if (shouldFail) {
            return { async toArray() { throw new Error('mongo down'); } };
          }
          const out = data.filter((d) => matches(d, filter || {}));
          return { async toArray() { return out.slice(); } };
        },
      };
    },
    _data: () => collections,
  };
}

// ─── computeDelayMultiplier ─────────────────────────────────────────────
describe('computeDelayMultiplier', () => {
  it('returns 1.0 at or above target success rate', () => {
    assert.equal(computeDelayMultiplier(0.85), 1);
    assert.equal(computeDelayMultiplier(0.95), 1);
    assert.equal(computeDelayMultiplier(1.0), 1);
  });

  it('scales linearly below target with default factor 3', () => {
    // 0.85 - 0.75 = 0.10 → 1 + 0.10 * 3 = 1.3
    assert.equal(Number(computeDelayMultiplier(0.75).toFixed(2)), 1.3);
    // 0.85 - 0.5 = 0.35 → 1 + 0.35 * 3 = 2.05
    assert.equal(Number(computeDelayMultiplier(0.5).toFixed(2)), 2.05);
  });

  it('with default params, even successRate=0 stays under the cap', () => {
    // 1 + (0.85 - 0) * 3 = 3.55 < MAX_DELAY_MULTIPLIER. The cap is a
    // safety net for misconfigured callers (e.g. backoffFactor=20).
    assert.equal(Number(computeDelayMultiplier(0).toFixed(2)), 3.55);
  });

  it('caps at MAX_DELAY_MULTIPLIER when caller passes an aggressive factor', () => {
    // 1 + (0.85 - 0) * 20 = 18 → capped at MAX_DELAY_MULTIPLIER.
    assert.equal(
      computeDelayMultiplier(0, DEFAULT_TARGET_SUCCESS_RATE, 20),
      MAX_DELAY_MULTIPLIER
    );
  });

  it('returns 1.0 on garbage input', () => {
    assert.equal(computeDelayMultiplier(NaN), 1);
    assert.equal(computeDelayMultiplier('0.5'), 1);
    assert.equal(computeDelayMultiplier(undefined), 1);
  });

  it('respects custom target + factor', () => {
    // target=0.95, factor=1, sr=0.85 → 1 + 0.10 * 1 = 1.10
    assert.equal(Number(computeDelayMultiplier(0.85, 0.95, 1).toFixed(2)), 1.10);
  });
});

// ─── aggregateHourlyRollups ─────────────────────────────────────────────
describe('aggregateHourlyRollups', () => {
  function fakeRollup(hour, byMarketplace) {
    return { hour, byMarketplace };
  }

  it('returns empty array for empty / non-array input', () => {
    assert.deepEqual(aggregateHourlyRollups([]), []);
    assert.deepEqual(aggregateHourlyRollups(null), []);
    assert.deepEqual(aggregateHourlyRollups(undefined), []);
  });

  it('groups by (marketplace, hourUtc) and folds attempts/successes', () => {
    const hour14 = new Date('2026-05-14T14:00:00Z');
    const hour14b = new Date('2026-05-15T14:00:00Z'); // same hourUtc=14
    const hour02 = new Date('2026-05-14T02:00:00Z');

    const hints = aggregateHourlyRollups(
      [
        fakeRollup(hour14, { DE: { attempts: 100, successes: 90 } }),
        fakeRollup(hour14b, { DE: { attempts: 100, successes: 70 } }),
        fakeRollup(hour02, { DE: { attempts: 100, successes: 100 } }),
      ],
      { minObservations: 50 }
    );

    const de14 = hints.find((h) => h.marketplace === 'DE' && h.hourUtc === 14);
    const de02 = hints.find((h) => h.marketplace === 'DE' && h.hourUtc === 2);

    assert.ok(de14);
    assert.equal(de14.attempts, 200);
    assert.equal(de14.successes, 160);
    assert.equal(de14.successRate, 0.8);
    // 0.85 - 0.80 = 0.05 → 1.15
    assert.equal(Number(de14.recommendedDelayMultiplier.toFixed(2)), 1.15);

    assert.ok(de02);
    assert.equal(de02.successRate, 1);
    assert.equal(de02.recommendedDelayMultiplier, 1);
  });

  it('drops buckets below minObservations safety floor', () => {
    const hour14 = new Date('2026-05-14T14:00:00Z');
    const hints = aggregateHourlyRollups(
      [fakeRollup(hour14, { DE: { attempts: 10, successes: 5 } })],
      { minObservations: 50 }
    );
    assert.equal(hints.length, 0);
  });

  it('ignores marketplaces with zero attempts (avoids divide-by-zero noise)', () => {
    const hour14 = new Date('2026-05-14T14:00:00Z');
    const hints = aggregateHourlyRollups(
      [fakeRollup(hour14, { DE: { attempts: 0, successes: 0 } })],
      { minObservations: 1 }
    );
    assert.equal(hints.length, 0);
  });

  it('ignores rollup rows missing hour or with invalid hour', () => {
    const hints = aggregateHourlyRollups(
      [
        { byMarketplace: { DE: { attempts: 100, successes: 100 } } },
        { hour: 'not a date', byMarketplace: { DE: { attempts: 100, successes: 100 } } },
        { hour: new Date('2026-05-14T14:00:00Z'), byMarketplace: { DE: { attempts: 100, successes: 100 } } },
      ],
      { minObservations: 50 }
    );
    assert.equal(hints.length, 1);
  });

  it('accepts hour as ISO string (db sometimes returns strings)', () => {
    const hints = aggregateHourlyRollups(
      [{ hour: '2026-05-14T14:00:00Z', byMarketplace: { DE: { attempts: 100, successes: 50 } } }],
      { minObservations: 50 }
    );
    assert.equal(hints.length, 1);
    assert.equal(hints[0].hourUtc, 14);
  });

  it('skips non-MARKETPLACES entries silently (forward-compat)', () => {
    const hour14 = new Date('2026-05-14T14:00:00Z');
    const hints = aggregateHourlyRollups(
      [
        fakeRollup(hour14, {
          DE: { attempts: 100, successes: 50 },
          XX: { attempts: 100, successes: 50 }, // unknown — ignored
        }),
      ],
      { minObservations: 50 }
    );
    assert.equal(hints.length, 1);
    assert.equal(hints[0].marketplace, 'DE');
  });
});

// ─── getDelayMultiplier ─────────────────────────────────────────────────
describe('getDelayMultiplier', () => {
  function makeHints(rows) {
    const m = new Map();
    for (const r of rows) m.set(`${r.marketplace}|${r.hourUtc}`, r);
    return m;
  }

  it('returns 1.0 when no hint matches', () => {
    const hints = new Map();
    assert.equal(getDelayMultiplier(hints, { marketplace: 'DE', hourUtc: 14 }), 1);
  });

  it('returns 1.0 for invalid input (defensive)', () => {
    assert.equal(getDelayMultiplier(null, { marketplace: 'DE', hourUtc: 14 }), 1);
    assert.equal(getDelayMultiplier(new Map(), { marketplace: 0, hourUtc: 14 }), 1);
    assert.equal(getDelayMultiplier(new Map(), { marketplace: 'DE', hourUtc: -1 }), 1);
    assert.equal(getDelayMultiplier(new Map(), { marketplace: 'DE', hourUtc: 24 }), 1);
    assert.equal(getDelayMultiplier(new Map(), { marketplace: 'DE', hourUtc: 'noon' }), 1);
  });

  it('returns the hint multiplier on match', () => {
    const hints = makeHints([{
      marketplace: 'DE',
      hourUtc: 14,
      attempts: 200,
      successRate: 0.5,
      recommendedDelayMultiplier: 2.05,
    }]);
    assert.equal(getDelayMultiplier(hints, { marketplace: 'DE', hourUtc: 14 }), 2.05);
  });

  it('falls back to 1.0 when hint sample is below minObservations safety floor', () => {
    // Defensive — even if a small-sample hint somehow got persisted.
    const hints = makeHints([{
      marketplace: 'DE',
      hourUtc: 14,
      attempts: 5,
      successRate: 0.0,
      recommendedDelayMultiplier: 4,
    }]);
    assert.equal(
      getDelayMultiplier(hints, { marketplace: 'DE', hourUtc: 14, minObservations: 50 }),
      1
    );
  });

  it('caps even a misconfigured hint at MAX_DELAY_MULTIPLIER', () => {
    const hints = makeHints([{
      marketplace: 'DE',
      hourUtc: 14,
      attempts: 1000,
      successRate: 0,
      recommendedDelayMultiplier: 999,
    }]);
    assert.equal(
      getDelayMultiplier(hints, { marketplace: 'DE', hourUtc: 14 }),
      MAX_DELAY_MULTIPLIER
    );
  });

  it('falls back to 1.0 for non-numeric / sub-1 multipliers (defensive)', () => {
    const hints = makeHints([{
      marketplace: 'DE',
      hourUtc: 14,
      attempts: 1000,
      successRate: 1,
      recommendedDelayMultiplier: 0.5, // should never appear, but be safe
    }]);
    assert.equal(getDelayMultiplier(hints, { marketplace: 'DE', hourUtc: 14 }), 1);
  });
});

// ─── persistence ────────────────────────────────────────────────────────
describe('writeScheduleHints + readScheduleHints', () => {
  const HINTS = [
    { marketplace: 'DE', hourUtc: 14, attempts: 200, successes: 100, successRate: 0.5, recommendedDelayMultiplier: 2.05 },
    { marketplace: 'IT', hourUtc: 2,  attempts: 150, successes: 145, successRate: 0.97, recommendedDelayMultiplier: 1 },
  ];

  it('writes hints and reads them back into a keyed Map', async () => {
    const db = makeFakeDb();
    const n = await writeScheduleHints(db, HINTS);
    assert.equal(n, 2);
    const got = await readScheduleHints(db);
    assert.equal(got.size, 2);
    assert.equal(got.get('DE|14').successRate, 0.5);
    assert.equal(got.get('IT|2').recommendedDelayMultiplier, 1);
  });

  it('replace-all semantics: second write wipes the first', async () => {
    const db = makeFakeDb();
    await writeScheduleHints(db, HINTS);
    const overrideHints = [
      { marketplace: 'DE', hourUtc: 14, attempts: 500, successes: 480, successRate: 0.96, recommendedDelayMultiplier: 1 },
    ];
    await writeScheduleHints(db, overrideHints);
    const got = await readScheduleHints(db);
    assert.equal(got.size, 1);
    assert.equal(got.get('DE|14').recommendedDelayMultiplier, 1);
    assert.equal(got.has('IT|2'), false);
  });

  it('writing an empty array clears the collection', async () => {
    const db = makeFakeDb();
    await writeScheduleHints(db, HINTS);
    const n = await writeScheduleHints(db, []);
    assert.equal(n, 0);
    const got = await readScheduleHints(db);
    assert.equal(got.size, 0);
  });

  it('returns 0 + logs on DB error (advisory, never throws)', async () => {
    const db = makeFakeDb({ shouldFail: true });
    const n = await writeScheduleHints(db, HINTS);
    assert.equal(n, 0);
  });

  it('readScheduleHints returns an empty Map on DB error', async () => {
    const db = makeFakeDb({ shouldFail: true });
    const got = await readScheduleHints(db);
    assert.equal(got.size, 0);
  });

  it('returns 0 when given null/non-array hints', async () => {
    const db = makeFakeDb();
    assert.equal(await writeScheduleHints(db, null), 0);
    assert.equal(await writeScheduleHints(null, []), 0);
  });
});

// ─── public exports sanity ──────────────────────────────────────────────
describe('learnedSchedule public surface', () => {
  it('exposes documented constants', () => {
    assert.equal(typeof DEFAULT_MIN_OBSERVATIONS, 'number');
    assert.equal(typeof DEFAULT_TARGET_SUCCESS_RATE, 'number');
    assert.equal(typeof MAX_DELAY_MULTIPLIER, 'number');
    assert.equal(SCHEDULE_HINTS_COLLECTION, 'scrape_schedule_hints');
  });
});
