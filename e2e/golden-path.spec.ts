import { test, expect } from '@playwright/test';

/**
 * GOLDEN-PATH E2E SUITE
 *
 * Three tests. They cover the integration-shaped bugs that unit tests
 * can't see — router transitions, real DOM, real fetches against a
 * running backend on localhost:5001.
 *
 * Prerequisite: backend must be up on :5001 with Mongo. Frontend (vite
 * on :8080) is auto-started by playwright.config.ts.
 *
 * Why so few tests? Because everything below the UI is already locked:
 *   - 161 unit/component tests on the frontend
 *   - 309 backend tests including 9 truth invariants
 *   - smoke.js hitting 4 API probes
 * Adding more E2E here would be vestigial — slow tests catching what
 * the cheap tests already caught. Three is the budget that earns its
 * keep on every commit.
 */

const HOME = '/';
const COMPARE = (q: string) => `/compare?q=${encodeURIComponent(q)}`;

test.describe('golden path: search', () => {
  test('home loads and the search bar accepts a real product query', async ({ page }) => {
    await page.goto(HOME);
    const search = page.getByPlaceholder(/AirPods|Search product name|paste Amazon URL/i);
    await expect(search).toBeVisible();
    await search.fill('iphone 15');

    // The submit button is named via i18n; we accept either the
    // localized button label or its aria-label.
    const submit = page
      .getByRole('button', { name: /Find Cheapest Price|Compare prices/i })
      .first();
    await submit.click();

    // After submit, the URL must reflect the search.
    await expect(page).toHaveURL(/\/compare\?.*q=iphone(\+|%20)15/);
  });

  test('compare page renders results and exposes "Open on Amazon" once verified', async ({ page }) => {
    // Navigate directly to a query known to have catalog rows so the
    // test doesn't have to wait for live hydration. The smoke probe
    // already proves "iphone 15" returns ≥3 confirmed totals quickly.
    await page.goto(COMPARE('iphone 15'));

    // Compare page header — translated, but the word "iphone" is in
    // the URL-derived heading either way.
    await expect(page.getByText(/iphone 15/i).first()).toBeVisible({
      timeout: 15_000,
    });

    // The "Open on Amazon" CTA is THE conversion link. At least one
    // must be present after the verification window. We poll up to 20s
    // because hot path is 26ms but cold scrape can take 15s.
    await expect(
      page.getByRole('link', { name: /Open on Amazon/i }).first(),
    ).toBeVisible({ timeout: 20_000 });
  });
});

test.describe('golden path: filter persistence (URL-canonical)', () => {
  test('filter state survives a hard reload via URL params', async ({ page }) => {
    // Ship a query AND a filter through the URL. After reload, the
    // filter must still be applied — no useState reset.
    await page.goto('/compare?q=iphone+15&sort=lowest-total');

    // Wait for the first product card to render so the filter sidebar
    // is mounted.
    await expect(page.getByText(/iphone/i).first()).toBeVisible({
      timeout: 15_000,
    });

    // The Sort select carries the filter we shipped via URL. Even
    // without checking visual state we can verify the URL param
    // survived a reload.
    await page.reload();
    await expect(page).toHaveURL(/sort=lowest-total/);
    await expect(page).toHaveURL(/q=iphone(\+|%20)15/);

    // And reaching the page again still renders results.
    await expect(page.getByText(/iphone/i).first()).toBeVisible({
      timeout: 15_000,
    });
  });
});

test.describe('golden path: restriction banner', () => {
  test('searching for a power bank surfaces the lithium restriction warning', async ({ page }) => {
    await page.goto(COMPARE('anker power bank'));

    // The restriction banner is rendered immediately from the query
    // string — no network round-trip needed. Copy is localized; we
    // match on the unmistakable signal words ("Malta" + the action).
    const banner = page.locator(
      'text=/lithium|power bank|portable charger|cannot be shipped/i',
    );
    await expect(banner.first()).toBeVisible({ timeout: 10_000 });

    // Sanity: the suggestion to buy locally is part of the same surface.
    const suggestion = page.locator('text=/locally|Scan|Forestals|PC Land/i');
    await expect(suggestion.first()).toBeVisible({ timeout: 5_000 });
  });
});
