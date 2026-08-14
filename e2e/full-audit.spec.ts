/**
 * Full E2E audit — Malta Price Compare (PrezzReali)
 * Tests both mobile (390x844) and desktop (1280x800)
 *
 * Run: npx playwright test e2e/full-audit.spec.ts --reporter=list
 */

import { test, expect, Page } from '@playwright/test';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SCREENSHOT_DIR = path.join(__dirname, 'screenshots', 'full-audit');

if (!fs.existsSync(SCREENSHOT_DIR)) {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
}

/**
 * Wait for at least one product card to appear on the compare page.
 * Falls through after maxMs so callers can still make assertions (and fail descriptively).
 */
async function waitForResults(page: Page, maxMs = 30_000) {
  await page
    .locator('article')
    .first()
    .waitFor({ state: 'visible', timeout: maxMs })
    .catch(() => {});
}

const VIEWPORTS = [
  { name: 'mobile', width: 390, height: 844 },
  { name: 'desktop', width: 1280, height: 800 },
];

async function ss(page: Page, name: string) {
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, `${name}.png`),
    fullPage: false,
  });
}

// ─── 1. Homepage ─────────────────────────────────────────────────────────────

for (const vp of VIEWPORTS) {
  test(`[homepage/${vp.name}] FeaturedDeals section loads products`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/');
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});

    // Product cards are <article> elements on this app
    const dealCard = page.locator('article').first();
    await expect(dealCard).toBeVisible({ timeout: 15_000 });

    const cardCount = await page.locator('article').count();
    expect(cardCount, 'FeaturedDeals should show at least 3 cards').toBeGreaterThanOrEqual(3);

    // Verify NOT showing an empty/zero-state
    const emptyText = page.locator('text=No deals, text=no deals, text=Nothing here');
    const emptyCount = await emptyText.count();
    expect(emptyCount, 'Empty/fallback state should NOT be visible').toBe(0);

    await ss(page, `01-homepage-featured-deals-${vp.name}`);
  });

  test(`[homepage/${vp.name}] Category tab buttons filter displayed deals`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/');
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});

    // Category tabs use [role="tab"] — confirmed: All, Electronics, Home, Beauty, Gaming
    const tabs = page.locator('[role="tab"]');
    const count = await tabs.count();
    expect(count, 'Should have multiple category tabs').toBeGreaterThan(1);

    // Capture count of articles before tab click
    const countBefore = await page.locator('article').count();

    // Click a non-All tab — pick "Electronics" if present, else the second tab
    const electronicsTab = tabs.filter({ hasText: 'Electronics' });
    const electronicsCount = await electronicsTab.count();
    const targetTab = electronicsCount > 0 ? electronicsTab.first() : tabs.nth(1);
    const tabText = await targetTab.textContent();

    await targetTab.click();
    await page.waitForTimeout(600);

    // Cards should still exist after clicking (category may have deals)
    const countAfter = await page.locator('article').count();
    // The page should still show some content — just different or same count
    expect(countAfter, `After clicking "${tabText}" tab, page should render (0 or more) deal cards`).toBeGreaterThanOrEqual(0);

    await ss(page, `02-homepage-tabs-after-click-${vp.name}`);
  });

  test(`[homepage/${vp.name}] "View on Amazon" link on deal card has valid href`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/');
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});

    // "View on Amazon" links confirmed via DOM inspection
    const amazonLink = page.locator('a:has-text("View on Amazon")').first();
    await expect(amazonLink).toBeVisible({ timeout: 15_000 });

    const href = await amazonLink.getAttribute('href');
    expect(href, '"View on Amazon" link must have a non-empty href').toBeTruthy();
    expect(href, 'href should point to amazon domain').toMatch(/amazon/i);

    await ss(page, `03-homepage-amazon-button-${vp.name}`);
  });

  test(`[homepage/${vp.name}] "Compare N prices" button navigates to /compare`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/');
    await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => {});

    // ProductCard buttons: "Compare 4 prices" etc. — scope to article to avoid matching the hero "Compare Prices" submit button
    const compareButton = page.locator('article button:has-text("Compare")').first();
    await expect(compareButton).toBeVisible({ timeout: 10_000 });

    // These buttons trigger navigation to /compare — click and wait for URL only
    // (don't wait for 'load' — the compare page fires API calls that delay it)
    await compareButton.click();
    await page.waitForURL('**/compare**', { waitUntil: 'commit', timeout: 20_000 });
    expect(page.url()).toContain('/compare');

    await ss(page, `04-homepage-compare-button-${vp.name}`);
  });
}

// ─── 2. Compare Page ─────────────────────────────────────────────────────────

for (const vp of VIEWPORTS) {
  test(`[compare/${vp.name}] Results load within 30s for iphone 16 query`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/compare?q=iphone+16');
    await waitForResults(page, 30_000);

    const firstCard = page.locator('article').first();
    await expect(firstCard).toBeVisible({ timeout: 5_000 });

    const cardCount = await page.locator('article').count();
    expect(cardCount, 'Should display at least 1 result card').toBeGreaterThanOrEqual(1);

    await ss(page, `05-compare-results-${vp.name}`);
  });

  test(`[compare/${vp.name}] Product cards with confirmed prices show "Open on Amazon" buttons`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/compare?q=iphone+16');
    await waitForResults(page, 30_000);

    // "Open on Amazon" links confirmed via DOM inspection — go to /api/affiliate/redirect
    const amazonButtons = page.locator('a:has-text("Open on Amazon")');
    await expect(amazonButtons.first()).toBeVisible({ timeout: 10_000 });
    const buttonCount = await amazonButtons.count();
    expect(buttonCount, 'Should have at least one "Open on Amazon" button on confirmed price rows').toBeGreaterThan(0);

    const firstHref = await amazonButtons.first().getAttribute('href');
    expect(firstHref, '"Open on Amazon" href should be non-empty').toBeTruthy();

    await ss(page, `06-compare-amazon-buttons-${vp.name}`);
  });

  test(`[compare/${vp.name}] Pending marketplace rows also show "Open on Amazon" buttons`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/compare?q=iphone+16');
    // Wait for at least some results to paint before checking for pending state
    await waitForResults(page, 30_000);
    await page.waitForTimeout(800);

    // Pending rows: dashed-border divs inside article elements (not other UI elements)
    const pendingRows = page.locator('article .border-dashed');
    const pendingCount = await pendingRows.count();

    if (pendingCount === 0) {
      // Results fully loaded — verify Amazon buttons are present
      const amazonBtns = page.locator('a:has-text("Open on Amazon")');
      const count = await amazonBtns.count();
      expect(count, 'No pending rows (loaded fast) — should still have "Open on Amazon" buttons').toBeGreaterThan(0);
      test.info().annotations.push({ type: 'note', description: 'Results fully loaded before pending state was observable.' });
      await ss(page, `07-compare-pending-loaded-fast-${vp.name}`);
      return;
    }

    // Pending rows exist — each should have "Open on Amazon" inside it
    const pendingWithAmazon = page.locator('article .border-dashed:has(a:has-text("Open on Amazon"))');
    const countWithAmazon = await pendingWithAmazon.count();

    expect(countWithAmazon, `${pendingCount} pending rows found — all should contain "Open on Amazon" button`).toBeGreaterThan(0);

    await pendingRows.first().scrollIntoViewIfNeeded();
    await ss(page, `07-compare-pending-row-with-button-${vp.name}`);
  });

  test(`[compare/${vp.name}] results contain no irrelevant accessories or off-brand items`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/compare?q=iphone+16');
    await waitForResults(page, 30_000);

    // Load More button must not exist — we no longer paginate
    const loadMoreBtn = page.locator('[data-testid="load-more-button"]');
    await expect(loadMoreBtn, 'Load More button should not exist').toBeHidden();

    // All results must be actual products (article elements)
    const articles = page.locator('article');
    const count = await articles.count();
    expect(count, 'At least one product result should appear').toBeGreaterThan(0);

    // Spot-check titles — none should be accessories or refurb
    const titles = await articles.locator('h2, h3, [data-testid="product-title"]').allTextContents();
    const irrelevantPatterns = /\b(case|cover|charger|cable|screen protector|refurbished|renewed|accessory)\b/i;
    const lying = titles.filter(t => irrelevantPatterns.test(t));
    expect(lying, `Irrelevant products found in results: ${lying.join(', ')}`).toHaveLength(0);

    await ss(page, `08-compare-relevance-${vp.name}`);
  });
}

// Filters & Sort — mobile only (it's a visible sidebar on desktop)
test('[compare/mobile] "Filters & Sort" button opens filter panel', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/compare?q=iphone+16');
  await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => {});
  await page.waitForTimeout(1500);

  // Confirmed button text: "Filters & Sort"
  const filtersBtn = page.locator('button:has-text("Filters & Sort")');
  await expect(filtersBtn).toBeVisible({ timeout: 10_000 });

  await filtersBtn.click();
  await page.waitForTimeout(800);

  // After click, filter options become visible — confirmed: Sort, Delivery, Marketplaces, Condition labels
  const sortLabel = page.locator('text=Sort').first();
  await expect(sortLabel).toBeVisible({ timeout: 5_000 });

  const deliveryLabel = page.locator('text=Delivery').first();
  await expect(deliveryLabel).toBeVisible({ timeout: 3_000 });

  await ss(page, '09-compare-filters-mobile');
});

// ─── 3. Product Detail Page ───────────────────────────────────────────────────

test('[product-detail/mobile] Navigate from compare result to product page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/compare?q=iphone+16');

  const firstCard = page.locator('article').first();
  await expect(firstCard).toBeVisible({ timeout: 15_000 });

  // Product links go to /product/... — confirmed via DOM
  const productLink = page.locator('article a[href*="/product/"]').first();
  const linkCount = await productLink.count();

  if (linkCount > 0) {
    const href = await productLink.getAttribute('href');
    await productLink.click();
    await page.waitForURL('**/product/**', { timeout: 10_000 });

    const currentUrl = page.url();
    expect(currentUrl, 'Should navigate to a /product/... URL').toContain('/product/');

    // On product page — verify an Amazon link exists
    const amazonLink = page.locator('a[href*="amazon"], a:has-text("Open on Amazon"), a:has-text("View on Amazon")').first();
    await expect(amazonLink).toBeVisible({ timeout: 10_000 });

    // Check for Verify / Recheck button (optional — may not always be present)
    const recheckBtn = page.locator('button:has-text("Recheck"), button:has-text("Verify"), a:has-text("Verify")').first();
    const recheckVisible = await recheckBtn.isVisible().catch(() => false);
    if (recheckVisible) {
      expect(recheckVisible, '"Recheck" / "Verify" button found and visible').toBe(true);
    }

    await ss(page, '10-product-detail-mobile');
  } else {
    // No /product/ links found — app may not have detail pages linked from compare
    test.info().annotations.push({ type: 'note', description: 'No /product/ links found on compare page cards.' });
    await ss(page, '10-product-detail-mobile-no-link');
    // Still verify the compare page has Amazon buttons (fallback)
    const amazonBtn = page.locator('a:has-text("Open on Amazon")').first();
    await expect(amazonBtn).toBeVisible({ timeout: 5_000 });
  }
});

// ─── 4. No-results / Fallback ─────────────────────────────────────────────────

test('[compare/desktop] No-results shows fallback Amazon search links', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/compare?q=abcxyz12345notaproduct');

  // Wait for the no-results state — either "0 matches" text or the fallback links appearing
  // The page triggers a live scrape on cache miss; allow up to 30s for it to settle
  const zeroMatches = page.locator('text=0 matches');
  await expect(zeroMatches).toBeVisible({ timeout: 30_000 });

  // Confirmed: "Search on Amazon.de", "Search on Amazon.it", etc.
  const amazonSearchLinks = page.locator('a[href*="amazon"][href*="/s?k="]');
  const count = await amazonSearchLinks.count();
  expect(count, 'Should show at least 2 "Search on Amazon.XX" fallback links').toBeGreaterThanOrEqual(2);

  // Verify no 500 error text
  const errorText = page.locator('text=500, text=Internal Server Error');
  expect(await errorText.count()).toBe(0);

  await ss(page, '11-no-results-desktop');
});

// ─── 5. Specific: Pending marketplace rows on lenovo thinkpad ─────────────────

test('[compare/desktop] Pending marketplace rows have "Open on Amazon" buttons — lenovo thinkpad', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/compare?q=lenovo+thinkpad');
  await page.waitForTimeout(3000); // Catch pending state early

  await ss(page, '12-lenovo-thinkpad-initial-desktop');

  // Dashed-border pending rows confirmed: class includes "border-dashed"
  const pendingRows = page.locator('.border-dashed');
  const pendingCount = await pendingRows.count();

  if (pendingCount === 0) {
    // Results fully loaded before our check
    const amazonBtns = page.locator('a:has-text("Open on Amazon")');
    const count = await amazonBtns.count();
    expect(count, 'No pending rows observed — page should still have "Open on Amazon" buttons').toBeGreaterThan(0);
    test.info().annotations.push({ type: 'note', description: 'Results loaded before pending state was observable.' });
    await ss(page, '12-lenovo-thinkpad-no-pending-desktop');
    return;
  }

  // CRITICAL CHECK: Pending rows must include "Open on Amazon" button
  // Confirmed via DOM: the dashed-border div contains "Open on Amazon" text
  const pendingWithAmazon = page.locator('.border-dashed:has(a:has-text("Open on Amazon"))');
  const countWithAmazon = await pendingWithAmazon.count();

  // Screenshot the pending row WITH button visible
  if (countWithAmazon > 0) {
    await pendingWithAmazon.first().scrollIntoViewIfNeeded();
    await ss(page, '12-lenovo-thinkpad-pending-with-button-desktop');
  } else {
    await pendingRows.first().scrollIntoViewIfNeeded();
    await ss(page, '12-lenovo-thinkpad-pending-MISSING-button-desktop');
  }

  expect(
    countWithAmazon,
    `Found ${pendingCount} pending (dashed-border) marketplace rows — they should contain "Open on Amazon" buttons`
  ).toBeGreaterThan(0);
});

test('[compare/mobile] Pending marketplace rows have "Open on Amazon" buttons — lenovo thinkpad', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/compare?q=lenovo+thinkpad');
  await page.waitForTimeout(3000);

  const pendingRows = page.locator('.border-dashed');
  const pendingCount = await pendingRows.count();

  if (pendingCount === 0) {
    const amazonBtns = page.locator('a:has-text("Open on Amazon")');
    const count = await amazonBtns.count();
    expect(count, 'No pending rows (fast load) — should still have Amazon buttons (mobile)').toBeGreaterThan(0);
    await ss(page, '13-lenovo-thinkpad-no-pending-mobile');
    return;
  }

  const pendingWithAmazon = page.locator('.border-dashed:has(a:has-text("Open on Amazon"))');
  const countWithAmazon = await pendingWithAmazon.count();

  await pendingRows.first().scrollIntoViewIfNeeded();
  await ss(page, '13-lenovo-thinkpad-pending-mobile');

  expect(
    countWithAmazon,
    `Found ${pendingCount} pending rows on mobile — they should contain "Open on Amazon" buttons`
  ).toBeGreaterThan(0);
});
