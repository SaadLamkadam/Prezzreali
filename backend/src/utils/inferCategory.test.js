/**
 * Tests for the localized category classifier.
 *
 * The catalog is mostly localized-titled (DE/IT/FR/ES), so the key contract is
 * that accented spellings, German compounds, and Romance inflections classify
 * correctly — an English-only matcher left most of the catalog uncategorized.
 * We also pin the two collision guards that diacritic-folding + leading-only
 * boundaries could otherwise break (casquette ≠ casque, phone case ≠ phone).
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { inferCategory } from './inferCategory.js';

describe('inferCategory — localized matching', () => {
  const cases = [
    // accented / Romance
    ['Écouteurs sans fil antibruit', 'Audio'],
    ['LAMA Casque Bluetooth avec micro', 'Audio'],
    ['EVVO Friggitrice ad Aria 6L', 'Home & Kitchen'],
    ['Tensiómetro de brazo digital', 'HealthDevices'],
    ["L'Oréal Paris Revitalift sérum", 'Beauty'],
    // German compounds / plurals (trailing-boundary trap)
    ['HP 304 Druckerpatronen schwarz', 'Printers'],
    ['Heißluftfritteuse XXL 8L', 'Home & Kitchen'],
    ['Bose QuietComfort Kopfhörer', 'Audio'],
    // brands (language-neutral)
    ['NESPRESSO Vertuo Pop', 'CoffeeMachines'],
    ['Royal Canin cibo per gatti', 'Pets'],
    ['Garmin Forerunner 255', 'Watches'],
  ];

  for (const [title, expected] of cases) {
    it(`classifies "${title.slice(0, 32)}" → ${expected}`, () => {
      assert.equal(inferCategory(title), expected);
    });
  }

  it('does not confuse a cap (casquette) with headphones (casque)', () => {
    assert.equal(inferCategory('Casquette de baseball homme'), 'Clothing');
  });

  it('tags a phone case as an Accessory, not a phone', () => {
    assert.equal(inferCategory('Coque iPhone 15 Pro silicone'), 'Accessories');
  });

  it('returns null when nothing matches (caller leaves it uncategorized)', () => {
    assert.equal(inferCategory('Random unmatchable widget thing 9000'), null);
    assert.equal(inferCategory(''), null);
    assert.equal(inferCategory(null), null);
  });
});
