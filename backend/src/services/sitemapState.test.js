/**
 * sitemap_state store tests.
 *
 * Pure decision helper (classifySitemapChange) gets exhaustive coverage.
 * Read/write paths use the same fake-db pattern as offerSnapshotStore.test
 * so a fresh reader sees the same idiom.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  readSitemapState,
  upsertSitemapState,
  classifySitemapChange,
  SITEMAP_STATE_COLLECTION,
} from './sitemapState.js';

function makeFakeDb({ shouldFail = false } = {}) {
  const collections = { [SITEMAP_STATE_COLLECTION]: [] };
  function matches(doc, filter) {
    if (!filter) return true;
    for (const k of Object.keys(filter)) {
      if (doc[k] !== filter[k]) return false;
    }
    return true;
  }
  return {
    collections,
    collection(name) {
      if (!(name in collections)) collections[name] = [];
      const data = collections[name];
      return {
        async findOne(filter) {
          if (shouldFail) throw new Error('mongo down');
          return data.find((d) => matches(d, filter)) || null;
        },
        async updateOne(filter, update, opts) {
          if (shouldFail) throw new Error('mongo down');
          const i = data.findIndex((d) => matches(d, filter));
          if (i >= 0) {
            data[i] = { ...data[i], ...(update.$set || {}) };
            return { matchedCount: 1, upsertedCount: 0 };
          }
          if (opts?.upsert) {
            data.push({ ...filter, ...(update.$set || {}) });
            return { matchedCount: 0, upsertedCount: 1 };
          }
          return { matchedCount: 0, upsertedCount: 0 };
        },
      };
    },
  };
}

describe('classifySitemapChange', () => {
  it('first-seen when no prior row exists', () => {
    assert.equal(
      classifySitemapChange({ lastmod: '2026-05-14' }, null),
      'first-seen'
    );
  });

  it('unknown when observed lastmod is missing', () => {
    // Amazon sometimes strips lastmod on certain shards. Treat as no
    // signal — do not enqueue, do not overwrite prior good lastmod.
    assert.equal(
      classifySitemapChange({ lastmod: null }, { lastmod: '2026-05-13' }),
      'unknown'
    );
    assert.equal(classifySitemapChange({}, null), 'unknown');
  });

  it('first-lastmod when prior row has null lastmod', () => {
    assert.equal(
      classifySitemapChange(
        { lastmod: '2026-05-14T18:00:00Z' },
        { lastmod: null }
      ),
      'first-lastmod'
    );
  });

  it('changed when observed lastmod is later than prior', () => {
    assert.equal(
      classifySitemapChange(
        { lastmod: '2026-05-14T18:00:00Z' },
        { lastmod: '2026-05-14T12:00:00Z' }
      ),
      'changed'
    );
  });

  it('unchanged when observed lastmod equals prior', () => {
    const same = '2026-05-14T18:00:00Z';
    assert.equal(
      classifySitemapChange({ lastmod: same }, { lastmod: same }),
      'unchanged'
    );
  });

  it('unchanged when observed lastmod is older than prior (Amazon does occasionally regress)', () => {
    assert.equal(
      classifySitemapChange(
        { lastmod: '2026-05-13' },
        { lastmod: '2026-05-14' }
      ),
      'unchanged'
    );
  });

  it('lexicographic ISO-8601 comparison works for date + datetime mix', () => {
    // ISO-8601 sorts correctly as strings, but date-only ('2026-05-14')
    // vs datetime ('2026-05-14T00:00:00Z') comparison must be sensible.
    assert.equal(
      classifySitemapChange(
        { lastmod: '2026-05-14T00:00:00Z' },
        { lastmod: '2026-05-14' }
      ),
      'changed'
    );
  });
});

describe('readSitemapState', () => {
  it('returns null on miss', async () => {
    const db = makeFakeDb();
    const row = await readSitemapState(db, { asin: 'B00TEST0001', marketplace: 'DE' });
    assert.equal(row, null);
  });

  it('returns null on missing args', async () => {
    const db = makeFakeDb();
    assert.equal(await readSitemapState(db, { asin: '', marketplace: 'DE' }), null);
    assert.equal(await readSitemapState(db, { asin: 'B0X', marketplace: '' }), null);
    assert.equal(await readSitemapState(null, { asin: 'B0X', marketplace: 'DE' }), null);
  });

  it('returns null on DB error (advisory, never throws)', async () => {
    const db = makeFakeDb({ shouldFail: true });
    const row = await readSitemapState(db, { asin: 'B00TEST0001', marketplace: 'DE' });
    assert.equal(row, null);
  });

  it('upserts and reads back the same row, ASIN uppercased', async () => {
    const db = makeFakeDb();
    const ok = await upsertSitemapState(db, {
      asin: 'b00test0001',
      marketplace: 'DE',
      lastmod: '2026-05-14',
    });
    assert.equal(ok, true);
    const row = await readSitemapState(db, { asin: 'B00TEST0001', marketplace: 'DE' });
    assert.ok(row);
    assert.equal(row.asin, 'B00TEST0001');
    assert.equal(row.lastmod, '2026-05-14');
    assert.ok(row.seenAt instanceof Date);
  });

  it('upsert returns false on DB error, never throws', async () => {
    const db = makeFakeDb({ shouldFail: true });
    const ok = await upsertSitemapState(db, {
      asin: 'B00TEST0001',
      marketplace: 'DE',
      lastmod: '2026-05-14',
    });
    assert.equal(ok, false);
  });

  it('upsert overwrites prior lastmod on second call', async () => {
    const db = makeFakeDb();
    await upsertSitemapState(db, {
      asin: 'B00TEST0002',
      marketplace: 'IT',
      lastmod: '2026-05-01',
    });
    await upsertSitemapState(db, {
      asin: 'B00TEST0002',
      marketplace: 'IT',
      lastmod: '2026-05-14',
    });
    const row = await readSitemapState(db, { asin: 'B00TEST0002', marketplace: 'IT' });
    assert.equal(row.lastmod, '2026-05-14');
  });
});
