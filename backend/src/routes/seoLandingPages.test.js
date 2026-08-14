/**
 * Pure-function tests for the SEO landing page slug parser.
 *
 * The render path runs against a real DB in integration tests; here
 * we lock the parser so a hostile or malformed slug can't reach the
 * Mongo lookup.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseSlug } from './seoLandingPages.js';

describe('parseSlug', () => {
  it('extracts the trailing ASIN from a normal slug', () => {
    const r = parseSlug('kindle-paperwhite-B0CFPWLGF2');
    assert.deepEqual(r, { asin: 'B0CFPWLGF2', titleSlug: 'kindle-paperwhite' });
  });

  it('uppercases the ASIN', () => {
    const r = parseSlug('kindle-b0cfpwlgf2');
    assert.equal(r.asin, 'B0CFPWLGF2');
  });

  it('handles a slug that is just an ASIN', () => {
    const r = parseSlug('B0CFPWLGF2');
    assert.equal(r.asin, 'B0CFPWLGF2');
    assert.equal(r.titleSlug, '');
  });

  it('returns null when there is no trailing 10-char block', () => {
    assert.equal(parseSlug('kindle-paperwhite'), null);
  });

  it('returns null when the trailing block is too long or too short', () => {
    assert.equal(parseSlug('kindle-paperwhite-B0CFPWLGF2X'), null); // 11 chars
    assert.equal(parseSlug('kindle-paperwhite-B0CFPWLGF'), null); // 9 chars
  });

  it('returns null on non-Amazon-shaped 10-char strings', () => {
    // 10 chars, but doesn't start with B and isn't all digits — not an
    // Amazon ASIN. Filters typo URLs from reaching the DB.
    assert.equal(parseSlug('kindle-paperwhite-A0CFPWLGF2'), null);
  });

  it('accepts pure-digit ASINs (legacy ISBN-style)', () => {
    const r = parseSlug('book-1234567890');
    assert.equal(r.asin, '1234567890');
  });

  it('returns null for non-string input', () => {
    assert.equal(parseSlug(null), null);
    assert.equal(parseSlug(undefined), null);
    assert.equal(parseSlug(42), null);
    assert.equal(parseSlug({}), null);
  });

  it('caps slug length so a 10MB hostile path can\'t reach the DB', () => {
    const huge = 'x'.repeat(5000) + '-B0CFPWLGF2';
    const r = parseSlug(huge);
    // The cap chops to 200 chars — the ASIN should NOT be at the end of
    // the truncated form, so we get null.
    assert.equal(r, null);
  });

  it('strips whitespace before parsing', () => {
    const r = parseSlug('  kindle-B0CFPWLGF2  ');
    assert.equal(r?.asin, 'B0CFPWLGF2');
  });
});
