import { test, expect, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

/**
 * ACCESSIBILITY BASELINE
 *
 * Lane E. Minimal axe-core scan on the three core surfaces:
 *   - homepage
 *   - compare results page
 *   - product decision page
 *
 * The suite fails on `serious` and `critical` impact violations. Lower
 * severities are ignored at this stage — see
 * docs/ACCESSIBILITY_BASELINE.md for the severity policy.
 *
 * Documented allowlists. The first run on 2026-05-09 surfaced violations
 * already cataloged in docs/ACCESSIBILITY_BASELINE.md (known-violations
 * table). Each entry below corresponds 1:1 to a row in that table. The
 * test fails on any new selector or any new rule — the allowlist is a
 * baseline, not a blanket suppression.
 *
 * Adding a row here without adding the matching documentation row is
 * forbidden by the policy. Removing a row here is the goal: every fixed
 * violation should drop both the code entry and the doc entry together.
 *
 * Backend must be up on :5001. Frontend dev server is started by
 * playwright.config.ts on :3001.
 */

const SEVERE = ['serious', 'critical'] as const;
type Severity = (typeof SEVERE)[number];

interface AllowedNode {
  rule: string;
  selector: string; // exact axe `target.join(' ')` value
}

interface PageScan {
  url: string;
  label: string;
  allowed: AllowedNode[];
}

const SCANS: PageScan[] = [
  {
    label: 'homepage',
    url: '/',
    allowed: [
      // Brand neutrals on a warm cream background. Contrast is
      // intentional in current art direction but flagged by WCAG 2 AA.
      // See docs/ACCESSIBILITY_BASELINE.md A11Y-001 through A11Y-009.
      // Hero heading + display text (A11Y-001, A11Y-008).
      { rule: 'color-contrast', selector: 'h1' },
      { rule: 'color-contrast', selector: 'h1 > span' },
      { rule: 'color-contrast', selector: '.font-display' },
      { rule: 'color-contrast', selector: '.lg\\:text-3xl' },
      // Hero subhead and supporting copy (A11Y-002, A11Y-009).
      { rule: 'color-contrast', selector: '.lg\\:text-lg' },
      { rule: 'color-contrast', selector: '.space-y-4 > p:nth-child(1)' },
      { rule: 'color-contrast', selector: '.space-y-4 > p:nth-child(2)' },
      { rule: 'color-contrast', selector: '.space-y-4 > p:nth-child(3)' },
      // Search input placeholder color (A11Y-007).
      { rule: 'color-contrast', selector: 'input' },
      // Eyebrow + muted helpers using `text-muted-foreground/60` and
      // related opacities (A11Y-005-HOME).
      { rule: 'color-contrast', selector: '.mb-3 > .label-eyebrow' },
      { rule: 'color-contrast', selector: '.mt-5' },
      { rule: 'color-contrast', selector: '.text-muted-foreground\\/60' },
      // Trending-keyword chips (A11Y-006-HOME).
      { rule: 'color-contrast', selector: '.px-3.py-1\\.5.bg-secondary\\/40:nth-child(1)' },
      { rule: 'color-contrast', selector: '.px-3.py-1\\.5.bg-secondary\\/40:nth-child(2)' },
      { rule: 'color-contrast', selector: '.px-3.py-1\\.5.bg-secondary\\/40:nth-child(3)' },
      { rule: 'color-contrast', selector: '.px-3.py-1\\.5.bg-secondary\\/40:nth-child(4)' },
      // Success badge text (A11Y-006). axe sometimes reports this
      // node under the structural selector `.rounded > span`.
      { rule: 'color-contrast', selector: '.bg-success\\/10 > span' },
      { rule: 'color-contrast', selector: '.rounded > span' },
    ],
  },
  {
    label: 'compare',
    url: '/compare?q=iphone%2015',
    allowed: [
      // Muted helper text on the cream surface. Tracked as A11Y-008.
      { rule: 'color-contrast', selector: '.rounded' },
      { rule: 'color-contrast', selector: '.py-4 > .text-muted-foreground\\/70' },
    ],
  },
  {
    label: 'product',
    url: '/product/B0CHX1W1XY',
    allowed: [
      // Destructive alert copy on tinted background. Tracked as A11Y-009.
      { rule: 'color-contrast', selector: '.\\[\\&_p\\]\\:leading-relaxed' },
    ],
  },
];

async function runAxe(page: Page, allowed: AllowedNode[]) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();

  const allowedKey = (rule: string, selector: string) => `${rule}::${selector}`;
  const allowedSet = new Set(allowed.map((a) => allowedKey(a.rule, a.selector)));

  const newViolations = result.violations
    .filter((v) => SEVERE.includes(v.impact as Severity))
    .map((v) => ({
      ...v,
      nodes: v.nodes.filter((n) => {
        const sel = n.target.join(' ');
        return !allowedSet.has(allowedKey(v.id, sel));
      }),
    }))
    .filter((v) => v.nodes.length > 0);

  return newViolations.map((v) => ({
    rule: v.id,
    impact: v.impact,
    selectors: v.nodes.map((n) => n.target.join(' ')),
  }));
}

test.describe('accessibility baseline', () => {
  for (const scan of SCANS) {
    test(`${scan.label} has no new serious or critical axe violations`, async ({ page }) => {
      await page.goto(scan.url);
      await page.waitForLoadState('domcontentloaded');
      // Allow async first-paint to settle so axe sees real DOM, not skeleton.
      await page.waitForTimeout(1500);

      const fresh = await runAxe(page, scan.allowed);
      expect(
        fresh,
        `New severe a11y violations on ${scan.url}. Either fix them, or — only after evaluation — add a documented row to docs/ACCESSIBILITY_BASELINE.md and a matching allowlist entry in this file.\n${JSON.stringify(fresh, null, 2)}`,
      ).toEqual([]);
    });
  }
});
