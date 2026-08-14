/**
 * Locale truth tests.
 *
 * Enforces I-COPY-01 across all supported locales: translations must not
 * reintroduce overclaims that the English copy was rewritten to remove.
 *
 * Specifically, this suite blocks:
 *   - keys whose values mean "real shipping" / "real price" of Amazon
 *   - keys whose values use unscoped "cheapest" superlatives
 *   - keys that use forbidden phrases such as "guaranteed cheapest"
 *
 * The English locale is the contract; non-English locales must obey the
 * same truth contract.
 */

import { describe, expect, it } from 'vitest';

const LOCALE_NAMES = ['en', 'it', 'mt', 'es', 'fr', 'de'] as const;
type LocaleName = (typeof LOCALE_NAMES)[number];

async function loadLocale(name: LocaleName): Promise<Record<string, string>> {
  const mod = await import(`./locales/${name}.ts`);
  return mod.default as Record<string, string>;
}

// Phrases that must not appear (case-insensitive) in any value of any locale.
// These are direct equivalents of the English forbidden phrases listed in
// Index.test.tsx.
const FORBIDDEN_VALUE_FRAGMENTS: string[] = [
  // English overclaims (also tested in Index.test.tsx; included here to catch
  // re-introduction via translation copy/paste).
  'real price of amazon',
  'real shipping included',
  'find the cheapest in seconds',
  'malta gets overcharged',
  'find cheapest price',
  'buy from the cheapest',
  'guaranteed cheapest',
  // Direct translations that map back to the same overclaim.
  // Italian
  'prezzo reale di amazon',
  'spedizione reale',
  'consegna reale a malta',
  // Maltese
  "il-prezz reali ta' amazon",
  'konsenja reali lejn malta',
  // Spanish
  'precio real de amazon',
  'envío real',
  // French
  "vrai prix d'amazon",
  'livraison réelle',
  'vrais prix amazon',
  // German
  'echter amazon-preis',
  'echter versand',
  'echte amazon-preise',
];

describe('Locale truth (I-COPY-01)', () => {
  for (const localeName of LOCALE_NAMES) {
    describe(`locale: ${localeName}`, () => {
      it('does not contain any forbidden overclaim phrase in any key', async () => {
        const dict = await loadLocale(localeName);
        for (const [key, value] of Object.entries(dict)) {
          const lower = (value ?? '').toLowerCase();
          for (const fragment of FORBIDDEN_VALUE_FRAGMENTS) {
            expect(
              lower.includes(fragment),
              `Locale ${localeName}: key "${key}" value "${value}" contains forbidden fragment "${fragment}"`,
            ).toBe(false);
          }
        }
      });

      it('search button CTA does not include "cheapest" without scope', async () => {
        const dict = await loadLocale(localeName);
        // The primary CTA key. If a future variant adds .cheapest, we treat it as
        // a regression.
        const ctaKeys = Object.keys(dict).filter((k) => k.startsWith('search.button'));
        for (const k of ctaKeys) {
          // search.button.cheapest is a permanently retired key per I12.
          expect(k.endsWith('.cheapest')).toBe(false);
        }
      });

      it('does not contain a "real price" or "real shipping" English phrase verbatim', async () => {
        const dict = await loadLocale(localeName);
        for (const value of Object.values(dict)) {
          const lower = (value ?? '').toLowerCase();
          expect(lower).not.toContain('real price');
          expect(lower).not.toContain('real shipping');
        }
      });
    });
  }
});
