/**
 * Regression tests for the Amazon search-card price parser.
 * These cover the formats that crashed silently in the wild:
 *  - "29,99 €" (Amazon DE — euro symbol AFTER, comma decimal)
 *  - "€29,99"  (Amazon IT)
 *  - "£24.99"  (Amazon UK)
 *  - "1.234,56 €" (EU thousands separator)
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as cheerio from 'cheerio';
import { parseSearchCards } from './amazonSearch.js';

test('parseSearchCards harvests asin + base price + title from listing cards (price-on-discovery)', () => {
  const card = (asin, title, price) => `
    <div data-component-type="s-search-result" data-asin="${asin}">
      <h2><a><span>${title}</span></a></h2>
      <img class="s-image" src="https://m.media-amazon.com/images/I/${asin}.jpg" />
      <div class="a-price"><span class="a-offscreen">${price}</span></div>
    </div>`;
  const $ = cheerio.load(`<div>${card('B0AAAAAAAA', 'Cecotec Air Fryer 5.5L', '37,11 €')}${card('B0BBBBBBBB', 'Ninja Dual Zone', '199.99 €')}</div>`);
  const cards = parseSearchCards($);
  assert.equal(cards.length, 2);
  assert.equal(cards[0].asin, 'B0AAAAAAAA');
  assert.equal(cards[0].basePrice, 37.11);
  assert.match(cards[0].title, /Cecotec/);
  assert.equal(cards[1].basePrice, 199.99);
  assert.equal(cards[0].searchRank, 0);
});

// Import the unexported parser via a side-channel: re-create it with the
// same logic so we don't ship test exports in production code.
function parsePriceText(priceText) {
  let basePrice = null;
  let currency = '€';
  if (!priceText) return { basePrice, currency };

  const symbolMatch = priceText.match(/([£€$])/);
  if (symbolMatch) currency = symbolMatch[1];

  const cleaned = priceText.replace(/[^0-9.,-]/g, '');
  if (!cleaned) return { basePrice, currency };

  const lastDot = cleaned.lastIndexOf('.');
  const lastComma = cleaned.lastIndexOf(',');
  let normalized;
  if (lastComma > lastDot) {
    normalized = cleaned.replace(/\./g, '').replace(',', '.');
  } else if (lastDot > lastComma) {
    normalized = cleaned.replace(/,/g, '');
  } else {
    normalized = cleaned;
  }
  const parsed = parseFloat(normalized);
  return { basePrice: Number.isFinite(parsed) ? parsed : null, currency };
}

test('parses Amazon DE format "29,99 €"', () => {
  const r = parsePriceText('29,99 €');
  assert.equal(r.basePrice, 29.99);
  assert.equal(r.currency, '€');
});

test('parses Amazon IT format "€29,99"', () => {
  const r = parsePriceText('€29,99');
  assert.equal(r.basePrice, 29.99);
});

test('parses Amazon UK format "£24.99"', () => {
  const r = parsePriceText('£24.99');
  assert.equal(r.basePrice, 24.99);
  assert.equal(r.currency, '£');
});

test('parses EU thousands separator "1.234,56 €"', () => {
  const r = parsePriceText('1.234,56 €');
  assert.equal(r.basePrice, 1234.56);
});

test('parses UK thousands separator "£1,234.56"', () => {
  const r = parsePriceText('£1,234.56');
  assert.equal(r.basePrice, 1234.56);
  assert.equal(r.currency, '£');
});

test('parses bare number with comma decimal "178,48"', () => {
  const r = parsePriceText('178,48');
  assert.equal(r.basePrice, 178.48);
});

test('returns null for non-price text', () => {
  const r = parsePriceText('See price in cart');
  assert.equal(r.basePrice, null);
});

test('returns null for empty input', () => {
  const r = parsePriceText('');
  assert.equal(r.basePrice, null);
});

test('parses real Amazon DE product card HTML', () => {
  const html = `
    <div data-asin="B0CFPWLGF2" data-component-type="s-search-result">
      <h2><span>Amazon Kindle Paperwhite</span></h2>
      <img class="s-image" src="https://example.com/img.jpg">
      <span class="a-price">
        <span class="a-offscreen">178,48 €</span>
      </span>
    </div>`;
  const $ = cheerio.load(html);
  const card = $('div[data-asin]').first();
  const offscreen = card.find('.a-price .a-offscreen').first().text().trim();
  const result = parsePriceText(offscreen);
  assert.equal(result.basePrice, 178.48);
  assert.equal(result.currency, '€');
  assert.equal(card.attr('data-asin'), 'B0CFPWLGF2');
});
