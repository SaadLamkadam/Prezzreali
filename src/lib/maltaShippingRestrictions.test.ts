/**
 * Tests for the Malta-shipping restriction detector.
 *
 * Why this matters: when a user searches for an obviously-restricted category
 * (deodorant, perfume, power bank), Amazon EU will rarely ship it to Malta.
 * The restriction banner short-circuits a futile hydration loop and points
 * the user at a local alternative — but only if our keywords match.
 *
 * Pre-v1 the aerosol list required exact strings like "deodorant spray" and
 * missed plain "deodorant" / brand-name searches. These tests pin the
 * expanded keyword surface so future edits can't regress it.
 */

import { describe, expect, it } from 'vitest';
import { detectMaltaShippingRestriction } from './maltaShippingRestrictions';

describe('detectMaltaShippingRestriction — aerosol coverage', () => {
  const aerosolHits = [
    'deodorant',
    'antiperspirant',
    'body spray',
    'axe deodorant',
    'rexona',
    'nivea spray',
    'old spice deodorant',
    'lynx africa',
    'sure for men',
    'right guard',
    'dove deodorant',
  ];

  for (const query of aerosolHits) {
    it(`flags "${query}" as aerosol`, () => {
      const result = detectMaltaShippingRestriction(query);
      expect(result?.category).toBe('aerosol');
    });
  }

  // Negative: roll-on / stick variants should NOT be flagged.
  // Honesty principle — we'd rather miss the warning than wrongly tell
  // the user a roll-on can't ship.
  const aerosolMisses = [
    'nivea roll on deodorant',
    'roll-on antiperspirant',
    'deodorant stick',
    'crystal deodorant stone',
    'solid stick deodorant',
  ];

  for (const query of aerosolMisses) {
    it(`does NOT flag "${query}" as aerosol (roll-on / stick variant)`, () => {
      const result = detectMaltaShippingRestriction(query);
      expect(result?.category).not.toBe('aerosol');
    });
  }
});

describe('detectMaltaShippingRestriction — guards', () => {
  it('returns null for empty/short queries', () => {
    expect(detectMaltaShippingRestriction('')).toBeNull();
    expect(detectMaltaShippingRestriction('  ')).toBeNull();
    expect(detectMaltaShippingRestriction('ab')).toBeNull();
  });

  it('returns null for an unrelated query', () => {
    expect(detectMaltaShippingRestriction('iphone 15 case')).toBeNull();
  });

  it('still catches existing power-bank category (regression)', () => {
    const result = detectMaltaShippingRestriction('anker power bank 20000mah');
    expect(result?.category).toBe('lithium-power-bank');
  });
});

describe('detectMaltaShippingRestriction — oversized furniture', () => {
  const furnitureHits = [
    'mattress',
    'king size mattress',
    'memory foam mattress',
    'sofa',
    'corner sofa',
    'sofa bed',
    'couch',
    'bed frame',
    'divan bed',
    'wardrobe',
    'chest of drawers',
    'garden furniture set',
    'hot tub',
    'garden shed',
    'trampoline large',
  ];

  for (const query of furnitureHits) {
    it(`flags "${query}" as oversized-furniture`, () => {
      const result = detectMaltaShippingRestriction(query);
      expect(result?.category).toBe('oversized-furniture');
    });
  }

  // Small/infant items and accessories should NOT trigger the warning
  const furnitureMisses = [
    'crib mattress',
    'cot mattress',
    'mattress topper',
    'mattress protector',
    'sofa cover',
    'sofa throw',
  ];

  for (const query of furnitureMisses) {
    it(`does NOT flag "${query}" as oversized-furniture (small/accessory)`, () => {
      const result = detectMaltaShippingRestriction(query);
      expect(result?.category).not.toBe('oversized-furniture');
    });
  }
});

describe('detectMaltaShippingRestriction — large appliances', () => {
  const applianceHits = [
    'washing machine',
    'washer dryer',
    'tumble dryer',
    'dishwasher',
    'fridge freezer',
    'chest freezer',
    'range cooker',
    'integrated dishwasher',
    'built-in oven',
  ];

  for (const query of applianceHits) {
    it(`flags "${query}" as large-appliance`, () => {
      const result = detectMaltaShippingRestriction(query);
      expect(result?.category).toBe('large-appliance');
    });
  }

  // Compact/countertop appliances DO ship to Malta
  const applianceMisses = [
    'mini fridge',
    'bar fridge',
    'compact fridge',
    'tabletop dishwasher',
    'countertop dishwasher',
    'portable washing machine',
  ];

  for (const query of applianceMisses) {
    it(`does NOT flag "${query}" as large-appliance (compact variant)`, () => {
      const result = detectMaltaShippingRestriction(query);
      expect(result?.category).not.toBe('large-appliance');
    });
  }
});
