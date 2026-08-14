/**
 * refresh-schedule-hints — integration test for the refreshHints orchestrator.
 *
 * The CLI entry point (top-level await + process.exit) is exercised only
 * when the file is invoked as the main module, so importing for tests is
 * safe and does not touch real db / process.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { refreshHints } from './refresh-schedule-hints.js';
import { SCHEDULE_HINTS_COLLECTION } from '../services/learnedSchedule.js';

// In-memory fake supporting find/sort/toArray for worker_metrics_hourly,
// and deleteMany/insertMany/find/toArray for scrape_schedule_hints.
function makeFakeDb(seedRollups = []) {
  const collections = {
    worker_metrics_hourly: seedRollups.slice(),
    [SCHEDULE_HINTS_COLLECTION]: [],
  };
  function matches(doc, filter) {
    for (const k of Object.keys(filter || {})) {
      if (k === 'hour' && typeof filter[k] === 'object' && filter[k].$gte) {
        if (!(doc.hour && doc.hour >= filter[k].$gte)) return false;
        continue;
      }
      if (doc[k] !== filter[k]) return false;
    }
    return true;
  }
  return {
    collection(name) {
      if (!(name in collections)) collections[name] = [];
      const data = collections[name];
      return {
        find(filter) {
          let arr = data.filter((d) => matches(d, filter || {}));
          return {
            sort() { return this; },
            async toArray() { return arr.slice(); },
          };
        },
        async deleteMany() { data.length = 0; return {}; },
        async insertMany(docs) { data.push(...docs); return { insertedCount: docs.length }; },
      };
    },
    _data: () => collections,
  };
}

function rollupRow(hourIso, byMarketplace) {
  return { hour: new Date(hourIso), byMarketplace };
}

describe('refreshHints', () => {
  it('throws if db is missing', async () => {
    await assert.rejects(() => refreshHints({}), /requires \{ db \}/);
  });

  it('writes zero hints on an empty rollup set', async () => {
    const db = makeFakeDb([]);
    const summary = await refreshHints({ db, windowHours: 24 });
    assert.equal(summary.rollupsScanned, 0);
    assert.equal(summary.hintsWritten, 0);
    assert.equal(summary.sampleHint, null);
  });

  it('aggregates seeded rollups and writes hints; replace-all on second call', async () => {
    // 60 attempts per row × 3 rows for hourUtc=14 = 180 (≥ minObservations=50)
    // Use relative dates so the 14-day window always covers all three rows.
    const msPerDay = 24 * 60 * 60 * 1000;
    const daysAgoAt14 = (n) => new Date(Date.now() - n * msPerDay).toISOString().replace(/T\d{2}:/, 'T14:').replace(/\.\d{3}Z$/, '.000Z');
    const rollups = [
      rollupRow(daysAgoAt14(8), { DE: { attempts: 60, successes: 30 } }),
      rollupRow(daysAgoAt14(5), { DE: { attempts: 60, successes: 30 } }),
      rollupRow(daysAgoAt14(2), { DE: { attempts: 60, successes: 30 } }),
    ];
    const db = makeFakeDb(rollups);

    const summary = await refreshHints({ db, windowHours: 14 * 24 });
    assert.equal(summary.rollupsScanned, 3);
    assert.equal(summary.hintsWritten, 1);
    assert.ok(summary.sampleHint);
    assert.equal(summary.sampleHint.marketplace, 'DE');
    assert.equal(summary.sampleHint.hourUtc, 14);
    // 90 / 180 = 0.5 → 1 + (0.85-0.5)*3 = 2.05
    assert.equal(Number(summary.sampleHint.recommendedDelayMultiplier.toFixed(2)), 2.05);

    // Second call with no new rollups data: result is stable.
    const summary2 = await refreshHints({ db, windowHours: 14 * 24 });
    assert.equal(summary2.hintsWritten, 1);

    // Hints collection has exactly one row (replace-all).
    const hintRows = db._data()[SCHEDULE_HINTS_COLLECTION];
    assert.equal(hintRows.length, 1);
  });

  it('honors minObservations override', async () => {
    const msPerDay = 24 * 60 * 60 * 1000;
    const daysAgoAt14 = (n) => new Date(Date.now() - n * msPerDay).toISOString().replace(/T\d{2}:/, 'T14:').replace(/\.\d{3}Z$/, '.000Z');
    
    // 30 attempts < default 50 → dropped. Override to 10 → kept.
    const rollups = [
      rollupRow(daysAgoAt14(8), { DE: { attempts: 30, successes: 10 } }),
    ];
    const db = makeFakeDb(rollups);

    const dropped = await refreshHints({ db, windowHours: 24 * 30 });
    assert.equal(dropped.hintsWritten, 0);

    const kept = await refreshHints({ db, windowHours: 24 * 30, minObservations: 10 });
    assert.equal(kept.hintsWritten, 1);
  });
});
