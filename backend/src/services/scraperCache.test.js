/**
 * Unit tests for scraperCache pure helpers.
 *
 * DB read/write paths (readScraperCache / writeScraperCache) are exercised
 * by the integration tests added in 1b/1c, where the scrape flow has a real
 * fake-db in scope. The pure helpers — fingerprint + conditional-header
 * derivation — are the regression-sensitive surface and live here.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  computeBuyBoxHash,
  buildConditionalHeaders,
  interpretScrapeResponse,
} from './scraperCache.js';

describe('computeBuyBoxHash', () => {
  it('returns null for empty / missing input', () => {
    assert.equal(computeBuyBoxHash(null), null);
    assert.equal(computeBuyBoxHash(undefined), null);
    assert.equal(computeBuyBoxHash(''), null);
    assert.equal(computeBuyBoxHash(0), null);
    assert.equal(computeBuyBoxHash({}), null);
  });

  it('is stable across invocations on identical input', () => {
    const html = '<div id="corePrice"><span class="a-offscreen">€38.81</span></div>';
    assert.equal(computeBuyBoxHash(html), computeBuyBoxHash(html));
  });

  it('changes when buy-box HTML changes (e.g. price diff)', () => {
    const before = '<div id="corePrice"><span>€38.81</span></div>';
    const after = '<div id="corePrice"><span>€41.20</span></div>';
    assert.notEqual(computeBuyBoxHash(before), computeBuyBoxHash(after));
  });

  it('detects whitespace-only differences (no normalization)', () => {
    // Intentional: any DOM mutation should bust the fingerprint. Normalizing
    // whitespace would hide subtle template changes that signal a real
    // re-render (e.g. seller switch on the buy box).
    const a = '<div>€38.81</div>';
    const b = '<div>€38.81 </div>';
    assert.notEqual(computeBuyBoxHash(a), computeBuyBoxHash(b));
  });

  it('produces a 64-char hex SHA-256 digest', () => {
    const hash = computeBuyBoxHash('anything');
    assert.match(hash, /^[a-f0-9]{64}$/);
  });
});

describe('buildConditionalHeaders', () => {
  it('returns empty object when cache is null', () => {
    assert.deepEqual(buildConditionalHeaders(null), {});
  });

  it('returns empty object when cache has neither etag nor lastModified', () => {
    assert.deepEqual(
      buildConditionalHeaders({ etag: null, lastModified: null }),
      {}
    );
  });

  it('emits If-None-Match when etag present', () => {
    assert.deepEqual(
      buildConditionalHeaders({ etag: '"abc123"', lastModified: null }),
      { 'If-None-Match': '"abc123"' }
    );
  });

  it('emits If-Modified-Since when lastModified present', () => {
    assert.deepEqual(
      buildConditionalHeaders({
        etag: null,
        lastModified: 'Tue, 13 May 2026 18:00:00 GMT',
      }),
      { 'If-Modified-Since': 'Tue, 13 May 2026 18:00:00 GMT' }
    );
  });

  it('emits both when both are present', () => {
    const headers = buildConditionalHeaders({
      etag: '"xyz"',
      lastModified: 'Wed, 14 May 2026 00:00:00 GMT',
    });
    assert.equal(headers['If-None-Match'], '"xyz"');
    assert.equal(headers['If-Modified-Since'], 'Wed, 14 May 2026 00:00:00 GMT');
  });

  it('does not include null/undefined header values', () => {
    const headers = buildConditionalHeaders({
      etag: undefined,
      lastModified: 'Mon, 12 May 2026 00:00:00 GMT',
    });
    assert.equal('If-None-Match' in headers, false);
    assert.equal(headers['If-Modified-Since'], 'Mon, 12 May 2026 00:00:00 GMT');
  });
});

describe('interpretScrapeResponse', () => {
  const PRIOR = {
    etag: '"old-etag"',
    lastModified: 'Mon, 12 May 2026 00:00:00 GMT',
    buyBoxHash: computeBuyBoxHash('<div>€38.81</div>'),
  };

  it('304 returns not-modified-304 and preserves prior hash', () => {
    const r = interpretScrapeResponse({
      statusCode: 304,
      responseHeaders: { etag: '"old-etag"' },
      prior: PRIOR,
    });
    assert.equal(r.outcome, 'not-modified-304');
    assert.equal(r.shouldFullParse, false);
    assert.equal(r.newCacheState.buyBoxHash, PRIOR.buyBoxHash);
    assert.equal(r.newCacheState.etag, PRIOR.etag);
  });

  it('304 with no prior still returns not-modified-304 with null hash', () => {
    // Edge case: shouldn't happen in practice (you can't get 304 without an
    // If-None-Match header), but be defensive — don't crash on weird servers.
    const r = interpretScrapeResponse({ statusCode: 304, prior: null });
    assert.equal(r.outcome, 'not-modified-304');
    assert.equal(r.shouldFullParse, false);
    assert.equal(r.newCacheState.buyBoxHash, null);
  });

  it('non-200 non-304 returns incomplete + no cache write', () => {
    const r = interpretScrapeResponse({
      statusCode: 503,
      freshBuyBoxHtml: '<div>€38.81</div>',
      prior: PRIOR,
    });
    assert.equal(r.outcome, 'incomplete');
    assert.equal(r.shouldFullParse, true);
    assert.equal(r.newCacheState, null);
  });

  it('200 with no buy-box HTML returns incomplete + no cache write', () => {
    const r = interpretScrapeResponse({
      statusCode: 200,
      freshBuyBoxHtml: null,
      prior: PRIOR,
    });
    assert.equal(r.outcome, 'incomplete');
    assert.equal(r.shouldFullParse, true);
    assert.equal(r.newCacheState, null);
  });

  it('200 with no prior returns no-prior + full parse + new cache state', () => {
    const r = interpretScrapeResponse({
      statusCode: 200,
      responseHeaders: { etag: '"new"', 'last-modified': 'Tue, 13 May 2026 18:00:00 GMT' },
      freshBuyBoxHtml: '<div>€41.20</div>',
      prior: null,
    });
    assert.equal(r.outcome, 'no-prior');
    assert.equal(r.shouldFullParse, true);
    assert.equal(r.newCacheState.etag, '"new"');
    assert.equal(r.newCacheState.lastModified, 'Tue, 13 May 2026 18:00:00 GMT');
    assert.equal(r.newCacheState.buyBoxHash, computeBuyBoxHash('<div>€41.20</div>'));
  });

  it('200 with matching buy-box returns fingerprint-match + skip parse', () => {
    const r = interpretScrapeResponse({
      statusCode: 200,
      responseHeaders: { etag: '"new"' },
      freshBuyBoxHtml: '<div>€38.81</div>',
      prior: PRIOR,
    });
    assert.equal(r.outcome, 'fingerprint-match');
    assert.equal(r.shouldFullParse, false);
    // Hash stays the same (it is the same)
    assert.equal(r.newCacheState.buyBoxHash, PRIOR.buyBoxHash);
    // ETag is refreshed from the new response
    assert.equal(r.newCacheState.etag, '"new"');
  });

  it('200 with diverging buy-box returns fingerprint-changed + full parse', () => {
    const r = interpretScrapeResponse({
      statusCode: 200,
      responseHeaders: { etag: '"x"', 'last-modified': 'Wed, 14 May 2026 00:00:00 GMT' },
      freshBuyBoxHtml: '<div>€41.20</div>',
      prior: PRIOR,
    });
    assert.equal(r.outcome, 'fingerprint-changed');
    assert.equal(r.shouldFullParse, true);
    assert.notEqual(r.newCacheState.buyBoxHash, PRIOR.buyBoxHash);
    assert.equal(r.newCacheState.etag, '"x"');
    assert.equal(r.newCacheState.lastModified, 'Wed, 14 May 2026 00:00:00 GMT');
  });

  it('200 with prior.buyBoxHash null treats as no-prior', () => {
    const r = interpretScrapeResponse({
      statusCode: 200,
      freshBuyBoxHtml: '<div>€38.81</div>',
      prior: { etag: null, lastModified: null, buyBoxHash: null },
    });
    assert.equal(r.outcome, 'no-prior');
    assert.equal(r.shouldFullParse, true);
    assert.ok(r.newCacheState.buyBoxHash);
  });

  it('fingerprint-match falls back to prior etag when response omits it', () => {
    const r = interpretScrapeResponse({
      statusCode: 200,
      responseHeaders: {}, // server didn't emit etag this time
      freshBuyBoxHtml: '<div>€38.81</div>',
      prior: PRIOR,
    });
    assert.equal(r.outcome, 'fingerprint-match');
    assert.equal(r.newCacheState.etag, PRIOR.etag);
    assert.equal(r.newCacheState.lastModified, PRIOR.lastModified);
  });

  it('accepts both lowercased and titlecased response headers', () => {
    // got-scraping lowercases; some lib responses use TitleCase. Cover both.
    const lowercased = interpretScrapeResponse({
      statusCode: 200,
      responseHeaders: { etag: '"L"', 'last-modified': 'L-DATE' },
      freshBuyBoxHtml: '<div>x</div>',
      prior: null,
    });
    const titlecased = interpretScrapeResponse({
      statusCode: 200,
      responseHeaders: { ETag: '"T"', 'Last-Modified': 'T-DATE' },
      freshBuyBoxHtml: '<div>x</div>',
      prior: null,
    });
    assert.equal(lowercased.newCacheState.etag, '"L"');
    assert.equal(lowercased.newCacheState.lastModified, 'L-DATE');
    assert.equal(titlecased.newCacheState.etag, '"T"');
    assert.equal(titlecased.newCacheState.lastModified, 'T-DATE');
  });
});
