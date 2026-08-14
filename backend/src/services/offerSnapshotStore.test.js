/**
 * Tests for the Phase 6 OfferSnapshotStore + read model.
 *
 * Covers INV-SNAPSHOT-001:
 *   A failed/incomplete/blocked refresh attempt must never erase, demote, or
 *   overwrite a previous confirmed delivered-price snapshot.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  writeOfferSnapshotAttempt,
  writeConfirmedOfferSnapshot,
  getLatestAttempt,
  getLastConfirmedSnapshot,
  getMarketplaceSnapshotsForProduct,
  isConfirmable,
  preserveLastConfirmedOnFailure,
  OFFER_SNAPSHOT_COLLECTION,
} from './offerSnapshotStore.js';

import {
  deriveDisplayRow,
  getMarketplaceDisplay,
} from './offerSnapshotReadModel.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
// HERE = backend/src/services. ROOT = repo root (3 levels up).
const ROOT = path.resolve(HERE, '../../..');

// ───────────── In-memory fake DB (offer_snapshots only) ─────────────────────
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
            if (update.$set) {
              data[i] = { ...data[i], ...update.$set };
            }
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

// ─────────────────────── 1. Snapshot write ──────────────────────────────────
describe('OfferSnapshotStore — write semantics', () => {
  it('1. confirmed snapshot becomes isLastConfirmed=true', async () => {
    const { db } = makeFakeDb();
    const written = await writeConfirmedOfferSnapshot(db, baseSnapshot());
    assert.equal(written.isLastConfirmed, true);
    assert.equal(written.isLatestAttempt, true);

    const latest = await getLatestAttempt(db, 'B00TEST0001', 'amazon.de');
    const confirmed = await getLastConfirmedSnapshot(db, 'B00TEST0001', 'amazon.de');
    assert.ok(latest);
    assert.ok(confirmed);
    assert.equal(latest.scrapeAttemptId, 'attempt-1');
    assert.equal(confirmed.scrapeAttemptId, 'attempt-1');
  });

  it('2. new confirmed snapshot demotes previous last confirmed', async () => {
    const { db } = makeFakeDb();
    await writeConfirmedOfferSnapshot(db, baseSnapshot({ scrapeAttemptId: 'a1', totalDeliveredPrice: 110 }));
    await writeConfirmedOfferSnapshot(
      db,
      baseSnapshot({ scrapeAttemptId: 'a2', totalDeliveredPrice: 120, checkedAt: new Date(Date.now() + 1000).toISOString() }),
    );

    const all = await db.collection(OFFER_SNAPSHOT_COLLECTION).find({}).toArray();
    const confirmed = all.filter((r) => r.isLastConfirmed);
    assert.equal(confirmed.length, 1);
    assert.equal(confirmed[0].scrapeAttemptId, 'a2');

    const latest = all.filter((r) => r.isLatestAttempt);
    assert.equal(latest.length, 1);
    assert.equal(latest[0].scrapeAttemptId, 'a2');
  });

  it('3. failed snapshot becomes latestAttempt but preserves previous lastConfirmed', async () => {
    const { db } = makeFakeDb();
    await writeConfirmedOfferSnapshot(db, baseSnapshot({ scrapeAttemptId: 'good' }));

    await writeOfferSnapshotAttempt(
      db,
      baseSnapshot({
        scrapeAttemptId: 'bad',
        confidence: 'PARSER_FAILED',
        deliveryStatus: 'FAILED',
        itemPrice: null,
        shippingPrice: null,
        totalDeliveredPrice: null,
        failureReason: 'LOCALE_PATTERN_MISS',
      }),
    );

    const confirmed = await getLastConfirmedSnapshot(db, 'B00TEST0001', 'amazon.de');
    const latest = await getLatestAttempt(db, 'B00TEST0001', 'amazon.de');

    assert.ok(confirmed, 'previous confirmed must survive');
    assert.equal(confirmed.scrapeAttemptId, 'good');
    assert.equal(confirmed.totalDeliveredPrice, 110);

    assert.ok(latest);
    assert.equal(latest.scrapeAttemptId, 'bad');
    assert.equal(latest.isLastConfirmed, false);
    assert.equal(latest.confidence, 'PARSER_FAILED');
  });

  it('4. parser failure does not become SHIPPING_NOT_STATED (distinct confidences)', () => {
    const parser = baseSnapshot({ confidence: 'PARSER_FAILED', totalDeliveredPrice: null });
    const notStated = baseSnapshot({ confidence: 'SHIPPING_NOT_STATED', totalDeliveredPrice: null });
    assert.notEqual(parser.confidence, notStated.confidence);
    assert.equal(isConfirmable(parser), false);
    assert.equal(isConfirmable(notStated), false);
  });

  it('5. CAPTCHA_OR_BLOCKED does not become last confirmed', async () => {
    const { db } = makeFakeDb();
    await writeOfferSnapshotAttempt(
      db,
      baseSnapshot({
        scrapeAttemptId: 'blocked',
        confidence: 'CAPTCHA_OR_BLOCKED',
        deliveryStatus: 'FAILED',
        totalDeliveredPrice: null,
        itemPrice: null,
        shippingPrice: null,
      }),
    );
    const confirmed = await getLastConfirmedSnapshot(db, 'B00TEST0001', 'amazon.de');
    assert.equal(confirmed, null);
  });

  it('6. DELIVERY_NOT_AVAILABLE_TO_MALTA distinct from SHIPPING_NOT_STATED', () => {
    const a = baseSnapshot({ confidence: 'DELIVERY_NOT_AVAILABLE_TO_MALTA' });
    const b = baseSnapshot({ confidence: 'SHIPPING_NOT_STATED' });
    assert.notEqual(a.confidence, b.confidence);
    assert.equal(isConfirmable(a), false);
    assert.equal(isConfirmable(b), false);
  });

  it('7. unknown/incomplete snapshot does not clear confirmed total', async () => {
    const { db } = makeFakeDb();
    await writeConfirmedOfferSnapshot(db, baseSnapshot({ scrapeAttemptId: 'good' }));

    await writeOfferSnapshotAttempt(
      db,
      baseSnapshot({
        scrapeAttemptId: 'unknown',
        confidence: 'UNKNOWN',
        deliveryStatus: 'NOT_CONFIRMED',
        itemPrice: null,
        shippingPrice: null,
        totalDeliveredPrice: null,
      }),
    );

    const confirmed = await getLastConfirmedSnapshot(db, 'B00TEST0001', 'amazon.de');
    assert.ok(confirmed);
    assert.equal(confirmed.totalDeliveredPrice, 110);
    assert.equal(confirmed.scrapeAttemptId, 'good');
  });

  it('8. existing confirmed snapshot cannot be overwritten by failed attempt — even if caller forces flags', async () => {
    const { db } = makeFakeDb();
    await writeConfirmedOfferSnapshot(db, baseSnapshot({ scrapeAttemptId: 'good' }));

    // Caller maliciously tries to mark a parser-failed snapshot as confirmed.
    await writeOfferSnapshotAttempt(
      db,
      {
        ...baseSnapshot({
          scrapeAttemptId: 'evil',
          confidence: 'PARSER_FAILED',
          deliveryStatus: 'FAILED',
          itemPrice: null,
          shippingPrice: null,
          totalDeliveredPrice: null,
        }),
        isLastConfirmed: true, // ignored by store
        isLatestAttempt: true,
      },
    );

    const confirmed = await getLastConfirmedSnapshot(db, 'B00TEST0001', 'amazon.de');
    assert.ok(confirmed);
    assert.equal(confirmed.scrapeAttemptId, 'good');
    assert.equal(confirmed.confidence, 'CONFIRMED_TOTAL');
  });
});

// ─────────────────────── 9–13. Read model ───────────────────────────────────
describe('OfferSnapshotReadModel — display states', () => {
  it('9. CONFIRMED_TODAY when latest confirmed is fresh', () => {
    const now = Date.now();
    const row = deriveDisplayRow({
      marketplace: 'amazon.de',
      latestAttempt: baseSnapshot({ checkedAt: new Date(now - 60_000).toISOString() }),
      lastConfirmed: baseSnapshot({ checkedAt: new Date(now - 60_000).toISOString() }),
      nowMs: now,
    });
    assert.equal(row.displayState, 'CONFIRMED_TODAY');
    assert.equal(row.displayTotal, 110);
  });

  it('10. LAST_CONFIRMED_WITH_RECENT_FAILURE', () => {
    const now = Date.now();
    const row = deriveDisplayRow({
      marketplace: 'amazon.de',
      latestAttempt: baseSnapshot({
        scrapeAttemptId: 'fail',
        confidence: 'PARSER_FAILED',
        deliveryStatus: 'FAILED',
        totalDeliveredPrice: null,
        failureReason: 'LOCALE_PATTERN_MISS',
        checkedAt: new Date(now).toISOString(),
      }),
      lastConfirmed: baseSnapshot({ checkedAt: new Date(now - 2 * 86_400_000).toISOString() }),
      nowMs: now,
    });
    assert.equal(row.displayState, 'LAST_CONFIRMED_WITH_RECENT_FAILURE');
    assert.equal(row.displayTotal, 110);
    assert.equal(row.displayFailureReason, 'LOCALE_PATTERN_MISS');
    assert.match(row.userMessage, /LOCALE_PATTERN_MISS/);
  });

  it('11. NEVER_CHECKED', () => {
    const row = deriveDisplayRow({
      marketplace: 'amazon.de',
      latestAttempt: null,
      lastConfirmed: null,
    });
    assert.equal(row.displayState, 'NEVER_CHECKED');
    assert.match(row.userMessage, /Not checked yet/);
  });

  it('12. UNAVAILABLE distinct from SHIPPING_NOT_STATED', () => {
    const row = deriveDisplayRow({
      marketplace: 'amazon.de',
      latestAttempt: baseSnapshot({
        confidence: 'DELIVERY_NOT_AVAILABLE_TO_MALTA',
        deliveryStatus: 'UNAVAILABLE',
        itemPrice: null,
        shippingPrice: null,
        totalDeliveredPrice: null,
      }),
      lastConfirmed: null,
    });
    assert.equal(row.displayState, 'UNAVAILABLE');
    assert.ok(!/shipping not stated/i.test(row.userMessage || ''));
  });

  it('13. FAILED_NO_PRIOR_CONFIRMED names the reason without claiming "shipping not stated"', () => {
    const row = deriveDisplayRow({
      marketplace: 'amazon.de',
      latestAttempt: baseSnapshot({
        confidence: 'CAPTCHA_OR_BLOCKED',
        deliveryStatus: 'FAILED',
        itemPrice: null,
        shippingPrice: null,
        totalDeliveredPrice: null,
        failureReason: 'CAPTCHA',
      }),
      lastConfirmed: null,
    });
    assert.equal(row.displayState, 'FAILED_NO_PRIOR_CONFIRMED');
    assert.match(row.userMessage, /CAPTCHA/);
    assert.ok(!/shipping not stated/i.test(row.userMessage));
  });

  it('getMarketplaceDisplay returns one row per marketplace', async () => {
    const { db } = makeFakeDb();
    await writeConfirmedOfferSnapshot(db, baseSnapshot({ marketplace: 'amazon.de' }));
    const rows = await getMarketplaceDisplay(db, 'B00TEST0001');
    assert.equal(rows.length, 4);
    const de = rows.find((r) => r.marketplace === 'amazon.de');
    const it = rows.find((r) => r.marketplace === 'amazon.it');
    assert.equal(de.displayState, 'CONFIRMED_TODAY');
    assert.equal(it.displayState, 'NEVER_CHECKED');
  });
});

// ─────────────────────── 14–16. Routes / API audits ─────────────────────────
function readFile(rel) {
  return readFileSync(path.join(ROOT, rel), 'utf8');
}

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

describe('Phase 6 import-surface audit', () => {
  it('14. read-model integration shape (deriveDisplayRow returns required fields)', () => {
    const row = deriveDisplayRow({
      marketplace: 'amazon.it',
      latestAttempt: null,
      lastConfirmed: null,
    });
    for (const k of [
      'marketplace',
      'latestAttempt',
      'lastConfirmed',
      'displayState',
      'displayTotal',
      'displayShipping',
      'displayCurrency',
      'displayCheckedAt',
      'displayFailureReason',
      'userMessage',
    ]) {
      assert.ok(k in row, `missing ${k}`);
    }
  });

  it('15. no public route imports the snapshot store write functions', () => {
    const routesDir = path.join(ROOT, 'backend/src/routes');
    const files = listFilesRecursive(routesDir).filter(
      (p) => p.endsWith('.js') && !p.endsWith('.test.js'),
    );
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      assert.ok(
        !/writeOfferSnapshotAttempt|writeConfirmedOfferSnapshot/.test(src),
        `${f} must not import snapshot write functions`,
      );
    }
  });

  it('16. no public route writes snapshots — store imports forbidden in route layer (any usage)', () => {
    const routesDir = path.join(ROOT, 'backend/src/routes');
    const files = listFilesRecursive(routesDir).filter(
      (p) => p.endsWith('.js') && !p.endsWith('.test.js'),
    );
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      // Route layer may read via offerSnapshotReadModel, but NOT the store directly.
      assert.ok(
        !/from\s+['"][^'"]*offerSnapshotStore['"]/.test(src),
        `${f} must not import offerSnapshotStore`,
      );
    }
  });

  it('Phase 6 store does not import any live-scrape surface', () => {
    const src = readFile('backend/src/services/offerSnapshotStore.js');
    const forbidden = [
      'got-scraping',
      'axios',
      'cheerio',
      'node-fetch',
      'undici',
      'amazonSession',
      'amazonSearch',
      'productHydrator',
    ];
    for (const m of forbidden) {
      assert.ok(
        !new RegExp(`from\\s+['"][^'"]*${m}[^'"]*['"]`).test(src),
        `offerSnapshotStore must not import ${m}`,
      );
    }
    assert.ok(!/fetch\s*\(\s*['"]https?:\/\/[^'"]*amazon\./i.test(src), 'no live amazon fetch');
  });

  it('catalog-bootstrap (Phase 5) does not import offerSnapshotStore', () => {
    const src = readFile('backend/src/scripts/catalog-bootstrap.js');
    assert.ok(!/offerSnapshotStore/.test(src));
    assert.ok(!/offerSnapshotReadModel/.test(src));
  });

  it('server.js does not import offerSnapshotStore at top level', () => {
    const src = readFile('backend/src/server.js');
    assert.ok(!/from\s+['"][^'"]*offerSnapshotStore['"]/.test(src));
  });
});

// ─────────────────────── 17–18. Bootstrap integration ───────────────────────
describe('Phase 6 ↔ Phase 5 bootstrap interaction', () => {
  it('17. queued hydration candidates do not imply overwriting existing confirmed snapshots', async () => {
    const { db } = makeFakeDb();

    // Existing confirmed snapshot survives Phase-5 bootstrap reruns by virtue
    // of Phase 5 not touching offer_snapshots at all and Phase 6 preserving
    // last confirmed on any non-confirmable subsequent write.
    await writeConfirmedOfferSnapshot(db, baseSnapshot({ scrapeAttemptId: 'pre-bootstrap' }));

    // Simulate a hydration "queue marker" arriving as a non-confirmable attempt.
    await writeOfferSnapshotAttempt(
      db,
      baseSnapshot({
        scrapeAttemptId: 'queued-marker',
        confidence: 'UNKNOWN',
        deliveryStatus: 'NOT_CONFIRMED',
        itemPrice: null,
        shippingPrice: null,
        totalDeliveredPrice: null,
      }),
    );

    const confirmed = await getLastConfirmedSnapshot(db, 'B00TEST0001', 'amazon.de');
    assert.ok(confirmed);
    assert.equal(confirmed.scrapeAttemptId, 'pre-bootstrap');
  });

  it('18. preserveLastConfirmedOnFailure helper rejects confirmable inputs', () => {
    assert.throws(() =>
      preserveLastConfirmedOnFailure(null, baseSnapshot({ confidence: 'CONFIRMED_TOTAL' })),
    );
    const out = preserveLastConfirmedOnFailure(
      baseSnapshot({ scrapeAttemptId: 'prev' }),
      baseSnapshot({ confidence: 'PARSER_FAILED', totalDeliveredPrice: null }),
    );
    assert.equal(out.preservedConfirmed.scrapeAttemptId, 'prev');
    assert.equal(out.failedAttempt.isLastConfirmed, false);
    assert.equal(out.failedAttempt.isLatestAttempt, true);
  });
});
