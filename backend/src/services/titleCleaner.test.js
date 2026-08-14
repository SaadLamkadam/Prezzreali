/**
 * Regression tests for the title cleaner inside amazonSearch.js.
 * The function is private to the parser, so we re-implement the same logic
 * here instead of exporting test surface from production code.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanTitle } from './titleCleaner.js';

test('keeps short titles intact', () => {
  assert.equal(cleanTitle('Apple iPhone 15 (128GB) - Black'), 'Apple iPhone 15 (128GB) - Black');
});

test('cuts at colon for SEO-stuffed titles', () => {
  const raw = 'Apple iPhone 17 256 GB: 6.3 Inch Display with ProMotion, A19 Chip, Centre Stage';
  assert.equal(cleanTitle(raw), 'Apple iPhone 17 256 GB');
});

test('cuts at " – " separator', () => {
  const raw = 'Amazon Kindle Paperwhite (16 GB) – Our fastest Kindle ever, with 7" glare-free display';
  assert.equal(cleanTitle(raw), 'Amazon Kindle Paperwhite (16 GB)');
});

test('cuts at first comma for long titles without other separators', () => {
  const raw = 'Sony WH-1000XM5 Wireless Noise Cancelling Bluetooth Headphones with Mic, Black Edition';
  assert.equal(cleanTitle(raw), 'Sony WH-1000XM5 Wireless Noise Cancelling Bluetooth Headphones with Mic');
});

test('hard caps at ~90 chars when no separator found', () => {
  const raw =
    'Some very long product title that has no separators at all just keeps going forever forever forever';
  const cleaned = cleanTitle(raw);
  assert.ok(cleaned.length <= 92);
  assert.ok(cleaned.endsWith('…'));
});

test('collapses whitespace', () => {
  assert.equal(cleanTitle('Hello   world\n\ttest'), 'Hello world test');
});

test('strips trailing German "von Brand" attribution', () => {
  assert.equal(cleanTitle('PlayStation 5 Console von Playstation'), 'PlayStation 5 Console');
});

test('strips concatenated German "Consolevon Brand"', () => {
  assert.equal(cleanTitle('PlayStation 5 Consolevon Playstation'), 'PlayStation 5 Console');
});

test('strips Italian "di Brand" attribution', () => {
  assert.equal(cleanTitle('iPhone 15 Pro di Apple'), 'iPhone 15 Pro');
});

test('strips French "par Brand" attribution', () => {
  assert.equal(cleanTitle('Casque Audio sans fil par Sony'), 'Casque Audio sans fil');
});

test('strips Spanish/French "de Brand" attribution', () => {
  assert.equal(cleanTitle('Samsung TV 55 pulgadas de Samsung'), 'Samsung TV 55 pulgadas');
});

test('strips English "by Brand" attribution', () => {
  assert.equal(cleanTitle('Wireless Earbuds Pro by Anker'), 'Wireless Earbuds Pro');
});

test('does not over-strip when result would be a stub', () => {
  // "Eau de Toilette" → stripping leaves "Eau" (3 chars) — keep original.
  assert.equal(cleanTitle('Eau de Toilette'), 'Eau de Toilette');
});

test('brand attribution stripping plays nicely with colon-cut titles', () => {
  const raw = 'Apple iPhone 17 256 GB von Apple: 6.3 Inch Display with ProMotion, A19 Chip';
  assert.equal(cleanTitle(raw), 'Apple iPhone 17 256 GB');
});
