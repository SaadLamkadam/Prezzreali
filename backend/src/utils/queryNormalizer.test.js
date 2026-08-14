import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  PRODUCT_INTENT,
  normalizeQueryText,
  tokenizeQuery,
  synonymsForToken,
  classifyQueryIntent,
  normalizeForSearch,
  buildCatalogTokenQuery,
  isTitleCompatibleWithIntent,
  filterByQueryIntent,
} from './queryNormalizer.js';

// ── normalizeQueryText ────────────────────────────────────────────────────────

describe('normalizeQueryText', () => {
  it('lowercases and trims', () => {
    assert.equal(normalizeQueryText('  Samsung TV  '), 'samsung tv');
  });

  it('collapses repeated whitespace', () => {
    assert.equal(normalizeQueryText('samsung  55  tv'), 'samsung 55 tv');
  });

  it('strips punctuation except hyphens', () => {
    assert.equal(normalizeQueryText('smart-tv!'), 'smart-tv');
  });

  it('returns empty string for non-string input', () => {
    assert.equal(normalizeQueryText(null), '');
    assert.equal(normalizeQueryText(undefined), '');
  });
});

// ── tokenizeQuery ─────────────────────────────────────────────────────────────

describe('tokenizeQuery', () => {
  it('splits on spaces', () => {
    assert.deepEqual(tokenizeQuery('samsung tv'), ['samsung', 'tv']);
  });

  it('filters stop words', () => {
    assert.deepEqual(tokenizeQuery('a tv for the bedroom'), ['tv', 'bedroom']);
  });

  it('filters single-character tokens', () => {
    const tokens = tokenizeQuery('a b samsung');
    assert.ok(!tokens.includes('a'));
    assert.ok(!tokens.includes('b'));
    assert.ok(tokens.includes('samsung'));
  });
});

// ── synonymsForToken ──────────────────────────────────────────────────────────

describe('synonymsForToken — television synonyms', () => {
  it('"tv" expands to television family', () => {
    const syns = synonymsForToken('tv');
    assert.ok(syns.includes('television'), 'must include television');
    assert.ok(syns.includes('fernseher'), 'must include fernseher');
    assert.ok(syns.includes('televisore'), 'must include televisore');
  });

  it('"fernseher" expands to television and tv', () => {
    const syns = synonymsForToken('fernseher');
    assert.ok(syns.includes('tv'));
    assert.ok(syns.includes('television'));
  });

  it('"televisore" expands to television and tv', () => {
    const syns = synonymsForToken('televisore');
    assert.ok(syns.includes('tv'));
    assert.ok(syns.includes('television'));
  });

  it('unknown token returns empty array', () => {
    assert.deepEqual(synonymsForToken('xyzzy'), []);
  });
});

// ── classifyQueryIntent ───────────────────────────────────────────────────────

describe('classifyQueryIntent', () => {
  it('"samsung tv" is classified as TELEVISION', () => {
    const { intent } = classifyQueryIntent(['samsung', 'tv']);
    assert.equal(intent, PRODUCT_INTENT.TELEVISION);
  });

  it('"fernseher" alone is classified as TELEVISION', () => {
    const { intent } = classifyQueryIntent(['fernseher']);
    assert.equal(intent, PRODUCT_INTENT.TELEVISION);
  });

  it('"smartphone" is classified as PHONE', () => {
    const { intent } = classifyQueryIntent(['smartphone']);
    assert.equal(intent, PRODUCT_INTENT.PHONE);
  });

  it('unknown tokens yield UNKNOWN intent', () => {
    const { intent } = classifyQueryIntent(['xyzzy123']);
    assert.equal(intent, PRODUCT_INTENT.UNKNOWN);
  });

  it('TELEVISION has higher priority than PHONE', () => {
    const { intent } = classifyQueryIntent(['tv', 'phone']);
    assert.equal(intent, PRODUCT_INTENT.TELEVISION);
  });
});

// ── buildCatalogTokenQuery ────────────────────────────────────────────────────

describe('buildCatalogTokenQuery', () => {
  it('produces $or synonym expansion for "tv"', () => {
    const { synonymsApplied } = normalizeForSearch('tv');
    const filter = buildCatalogTokenQuery(['tv'], synonymsApplied);
    assert.ok(filter.$or, 'single-token with synonyms should produce $or');
    const sources = filter.$or.map((c) => c.canonicalTitle.source);
    assert.ok(sources.some((s) => s === 'tv'));
    assert.ok(sources.some((s) => s === 'television'));
    assert.ok(sources.some((s) => s === 'fernseher'));
  });

  it('produces $and for multi-token query "samsung tv"', () => {
    const { synonymsApplied } = normalizeForSearch('samsung tv');
    const filter = buildCatalogTokenQuery(['samsung', 'tv'], synonymsApplied);
    assert.ok(filter.$and, 'multi-token should produce $and');
    assert.equal(filter.$and.length, 2);
    // samsung has no synonyms — direct regex
    const samsungClause = filter.$and.find((c) => c.canonicalTitle);
    assert.ok(samsungClause);
    // tv clause should have $or expansion
    const tvClause = filter.$and.find((c) => c.$or);
    assert.ok(tvClause);
  });

  it('returns empty object for empty token list', () => {
    assert.deepEqual(buildCatalogTokenQuery([], {}), {});
  });
});

// ── isTitleCompatibleWithIntent ───────────────────────────────────────────────

describe('isTitleCompatibleWithIntent', () => {
  it('Samsung phone title is excluded for TELEVISION intent', () => {
    const title = 'Samsung Galaxy S24 Smartphone 256GB';
    assert.equal(isTitleCompatibleWithIntent(title, PRODUCT_INTENT.TELEVISION), false);
  });

  it('Samsung TV title is kept for TELEVISION intent', () => {
    const title = 'Samsung 55 Zoll QLED Smart TV GQ55QN85C';
    assert.equal(isTitleCompatibleWithIntent(title, PRODUCT_INTENT.TELEVISION), true);
  });

  it('German TV title is kept for TELEVISION intent', () => {
    const title = 'Samsung GU55AU8079 LED Fernseher 55 Zoll';
    assert.equal(isTitleCompatibleWithIntent(title, PRODUCT_INTENT.TELEVISION), true);
  });

  it('Italian TV title is kept for TELEVISION intent', () => {
    const title = 'LG OLED55C44LA Smart Televisore OLED 55"';
    assert.equal(isTitleCompatibleWithIntent(title, PRODUCT_INTENT.TELEVISION), true);
  });

  it('TV title is excluded for PHONE intent', () => {
    const title = 'Samsung 65 Inch 4K QLED TV';
    assert.equal(isTitleCompatibleWithIntent(title, PRODUCT_INTENT.PHONE), false);
  });

  it('unknown intent allows all titles', () => {
    const title = 'Some Totally Unknown Product';
    assert.equal(isTitleCompatibleWithIntent(title, PRODUCT_INTENT.UNKNOWN), true);
  });
});

// ── filterByQueryIntent ───────────────────────────────────────────────────────

describe('filterByQueryIntent', () => {
  it('"samsung tv" query excludes TV mount (Wandhalterung) titles', () => {
    const products = [
      { canonicalTitle: 'Samsung GU55AU8079 LED Fernseher 55 Zoll' },
      { canonicalTitle: 'Xantron SF01 TV Wandhalterung für 32-65 Zoll Fernseher' },
      { canonicalTitle: 'Hama TV Wandhalterung schwenkbar 32-65 Zoll' },
    ];
    const { products: kept, filteredCount } = filterByQueryIntent(products, 'samsung tv');
    assert.equal(filteredCount, 2, 'two mount titles should be filtered');
    assert.equal(kept.length, 1, 'only the actual TV should remain');
    assert.ok(kept[0].canonicalTitle.includes('Fernseher'));
  });

  it('"tv mount" query keeps mount titles (accessory is the intent)', () => {
    const products = [
      { canonicalTitle: 'Xantron SF01 TV Wandhalterung für 32-65 Zoll' },
      { canonicalTitle: 'Hama Full Motion TV Wall Mount Bracket' },
      { canonicalTitle: 'Samsung GU55 LED Fernseher 55 Zoll' },
    ];
    const { products: kept, filteredCount } = filterByQueryIntent(products, 'tv mount');
    assert.equal(filteredCount, 0, 'mount query must not filter any mount titles');
    assert.equal(kept.length, 3, 'all titles should be kept when user wants a mount');
  });
});

// ── normalizeForSearch (full pipeline) ───────────────────────────────────────

describe('normalizeForSearch — full pipeline', () => {
  it('"samsung tv" produces correct structure', () => {
    const result = normalizeForSearch('samsung tv');
    assert.equal(result.normalized, 'samsung tv');
    assert.deepEqual(result.tokens, ['samsung', 'tv']);
    assert.ok(result.expandedTokens.includes('fernseher'));
    assert.equal(result.intent, PRODUCT_INTENT.TELEVISION);
    assert.ok(result.synonymsApplied['tv']);
  });

  it('"Samsung Fernseher" normalizes and classifies correctly', () => {
    const result = normalizeForSearch('Samsung Fernseher');
    assert.equal(result.intent, PRODUCT_INTENT.TELEVISION);
    assert.ok(result.expandedTokens.includes('tv'));
    assert.ok(result.expandedTokens.includes('television'));
  });
});
