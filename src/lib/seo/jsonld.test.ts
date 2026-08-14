/**
 * Truth-rule guards on homepage JSON-LD payloads.
 *
 * Regression: before v1 release closure, organizationLd().description
 * read "Real Amazon prices ... with shipping included." and faqLd()
 * answer #N referenced "real Malta shipping cost". Both overclaim
 * coverage and shipping verification. Both are forbidden by the
 * Homepage Truth Rule and the Locale Copy Truth Rule.
 */

import { describe, expect, it } from 'vitest';

import { organizationLd, faqLd, howToLd } from './jsonld';

const FORBIDDEN_FRAGMENTS = [
  'Real Amazon prices',
  'real Amazon prices',
  'real Malta shipping cost',
  'shipping included',
  'guaranteed cheapest',
  'cheapest in seconds',
  'live prices',
  'Malta gets overcharged',
  'Find Cheapest Price',
];

function flatten(value: unknown): string {
  return JSON.stringify(value);
}

describe('JSON-LD copy guards', () => {
  it('organizationLd description does not contain forbidden fragments', () => {
    const text = flatten(organizationLd());
    for (const f of FORBIDDEN_FRAGMENTS) {
      expect(text).not.toContain(f);
    }
  });

  it('faqLd payload does not contain forbidden fragments', () => {
    const text = flatten(faqLd());
    for (const f of FORBIDDEN_FRAGMENTS) {
      expect(text).not.toContain(f);
    }
  });

  it('howToLd payload does not contain forbidden fragments', () => {
    const text = flatten(howToLd());
    for (const f of FORBIDDEN_FRAGMENTS) {
      expect(text).not.toContain(f);
    }
  });

  it('organizationLd description uses scoped allowed wording', () => {
    const desc = (organizationLd() as { description: string }).description;
    expect(desc).toContain('Compare Amazon EU prices delivered to Malta');
    expect(desc).toContain('when verified');
  });
});
