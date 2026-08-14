import { test, expect, Page } from '@playwright/test';
import path from 'path';
import fs from 'fs';

const SCREENSHOTS_DIR = path.join(process.cwd(), 'test-results', 'audit-screenshots');

function ensureDir() {
  if (!fs.existsSync(SCREENSHOTS_DIR)) {
    fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  }
}

async function screenshot(page: Page, name: string): Promise<string> {
  ensureDir();
  const filepath = path.join(SCREENSHOTS_DIR, `${name}.png`);
  await page.screenshot({ path: filepath, fullPage: false });
  return filepath;
}

async function collectConsoleErrors(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => {
    errors.push(`PAGE ERROR: ${err.message}`);
  });
  return errors;
}

// ─── Flow 1 & 2: Search + "Open on Amazon" ────────────────────────────────────
test('Flow 1 & 2: Search flow + Open on Amazon button', async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  page.on('pageerror', (err) => { consoleErrors.push(`PAGE ERROR: ${err.message}`); });

  await page.goto('/compare');
  await screenshot(page, '01-compare-initial');

  // Fill search
  const searchInput = page.getByPlaceholder(/Search product name|paste Amazon URL/i);
  await expect(searchInput).toBeVisible({ timeout: 5000 });
  await searchInput.fill('macbook air');

  const submitBtn = page.getByRole('button', { name: /Find Cheapest Price|Compare prices/i }).first();
  await expect(submitBtn).toBeVisible({ timeout: 5000 });
  await submitBtn.click();

  // Wait up to 15s for product cards
  await expect(page.locator('article').first()).toBeVisible({ timeout: 15000 });
  await screenshot(page, '02-search-results-macbook-air');

  // Verify product images
  const images = page.locator('article img');
  const imageCount = await images.count();
  expect(imageCount, 'Products should have images').toBeGreaterThan(0);

  // Verify marketplace rows (DE/IT/FR/ES price rows)
  const marketplaceFlags = page.locator('article').first().locator('text=/🇩🇪|🇮🇹|🇫🇷|🇪🇸/');
  const mpCount = await marketplaceFlags.count();
  // Also check by MARKETPLACE_NAMES text fallbacks
  const deText = page.locator('article').first().locator('text=/Amazon.de|Amazon.it|Amazon.fr|Amazon.es/i');
  const deCount = await deText.count();
  expect(mpCount + deCount, 'Marketplace price rows should be visible').toBeGreaterThan(0);

  await screenshot(page, '03-marketplace-rows');

  // Verify "Open on Amazon" / buyNow buttons
  // The app uses t('table.buyNow') which in English is "Open on Amazon"
  // Wait for affiliate URLs to load (they load async)
  await page.waitForTimeout(3000);
  const amazonLinks = page.locator('a[href*="amazon."], a[href*="localhost:5001"]');
  const amazonLinkCount = await amazonLinks.count();

  // Also check for the StaleClickGate wrapper buttons
  const buyNowBtns = page.getByRole('link', { name: /Open on Amazon|Buy Now|View on Amazon/i });
  const buyNowCount = await buyNowBtns.count();

  await screenshot(page, '04-open-on-amazon-buttons');

  // Flow 2: Click Open on Amazon
  let flow2Status = 'SKIP';
  let flow2Detail = 'No Open on Amazon links found';

  if (buyNowCount > 0) {
    // Open in same tab to avoid popup permission issues
    const firstLink = buyNowBtns.first();
    const href = await firstLink.getAttribute('href');

    if (href && (href.includes('amazon.') || href.includes('localhost'))) {
      flow2Status = 'PASS';
      flow2Detail = `href="${href}" points to Amazon/affiliate redirect`;
    } else {
      // Check if StaleClickGate dialog appears
      await firstLink.click();
      await page.waitForTimeout(1000);
      const dialog = page.locator('[role="dialog"]');
      const dialogVisible = await dialog.isVisible().catch(() => false);
      if (dialogVisible) {
        const dialogLink = dialog.locator('a[href*="amazon."]');
        const dialogLinkCount = await dialogLink.count();
        flow2Status = dialogLinkCount > 0 ? 'PASS' : 'FAIL';
        flow2Detail = `StaleClickGate dialog appeared, amazon links inside: ${dialogLinkCount}`;
        await screenshot(page, '05-stale-click-gate-dialog');
      } else {
        flow2Status = 'FAIL';
        flow2Detail = `href="${href}" does not point to amazon.*`;
      }
    }
  } else if (amazonLinkCount > 0) {
    flow2Status = 'PASS';
    flow2Detail = `Found ${amazonLinkCount} amazon.* links on page`;
  }

  console.log(`\nFLOW: Search flow`);
  console.log(`STATUS: PASS`);
  console.log(`DETAIL: ${imageCount} product images, ${mpCount + deCount} marketplace rows visible`);
  console.log(`CONSOLE_ERRORS: ${consoleErrors.slice(0, 5).join(' | ') || 'none'}`);
  console.log(`SCREENSHOT: ${SCREENSHOTS_DIR}/02-search-results-macbook-air.png`);

  console.log(`\nFLOW: Open on Amazon button`);
  console.log(`STATUS: ${flow2Status}`);
  console.log(`DETAIL: ${flow2Detail}`);
  console.log(`CONSOLE_ERRORS: ${consoleErrors.slice(0, 5).join(' | ') || 'none'}`);
  console.log(`SCREENSHOT: ${SCREENSHOTS_DIR}/04-open-on-amazon-buttons.png`);
});

// ─── Flow 3: Load More button ─────────────────────────────────────────────────
test('Flow 3: Load More button', async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  page.on('pageerror', (err) => { consoleErrors.push(`PAGE ERROR: ${err.message}`); });

  await page.goto('/compare?q=macbook+air');
  await expect(page.locator('article').first()).toBeVisible({ timeout: 15000 });

  const initialCount = await page.locator('article').count();

  // Scroll to bottom
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(1000);
  await screenshot(page, '06-load-more-area');

  const loadMoreBtn = page.getByRole('button', { name: /Load More Results|Load more|Show more/i });
  const loadMoreVisible = await loadMoreBtn.isVisible().catch(() => false);

  let status = 'FAIL';
  let detail = `Load More button not found. Initial product count: ${initialCount}`;

  if (loadMoreVisible) {
    await loadMoreBtn.click();
    await page.waitForTimeout(3000);
    const newCount = await page.locator('article').count();
    const spinnerVisible = await page.locator('[class*="animate-spin"], [class*="spinner"]').isVisible().catch(() => false);

    if (newCount > initialCount || spinnerVisible) {
      status = 'PASS';
      detail = `Product count went from ${initialCount} to ${newCount}`;
    } else {
      status = 'FAIL';
      detail = `Clicked Load More but count stayed at ${newCount} (was ${initialCount})`;
    }
    await screenshot(page, '07-after-load-more');
  } else {
    // Check if the button exists but is not visible (maybe need to scroll more or only shows when more results available)
    const allLoadMoreBtns = page.getByRole('button', { name: /Load More|load more/i });
    const count = await allLoadMoreBtns.count();
    if (count > 0) {
      detail = `Load More button exists (count=${count}) but is not visible/reachable`;
    }
    await screenshot(page, '06-no-load-more-button');
  }

  console.log(`\nFLOW: Load More button`);
  console.log(`STATUS: ${status}`);
  console.log(`DETAIL: ${detail}`);
  console.log(`CONSOLE_ERRORS: ${consoleErrors.slice(0, 5).join(' | ') || 'none'}`);
  console.log(`SCREENSHOT: ${SCREENSHOTS_DIR}/06-load-more-area.png`);
});

// ─── Flow 4: Filters & Sort dropdown ─────────────────────────────────────────
test('Flow 4: Filters & Sort dropdown', async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  page.on('pageerror', (err) => { consoleErrors.push(`PAGE ERROR: ${err.message}`); });

  await page.goto('/compare?q=macbook+air');
  await expect(page.locator('article').first()).toBeVisible({ timeout: 15000 });

  await screenshot(page, '08-before-filters');

  // Desktop (1280px): Sort combobox is always visible in the sidebar
  // Mobile: "Filters & Sort" toggle button appears
  const sortCombobox = page.locator('[role="combobox"]').nth(1); // index 0 is hidden, index 1 is visible desktop sort
  const sortComboboxVisible = await sortCombobox.isVisible().catch(() => false);

  // Filters & Sort toggle button (visible at all viewports as "Filters & Sort")
  const mobileToggle = page.locator('button:has-text("Filters")').first();
  const mobileToggleVisible = await mobileToggle.isVisible().catch(() => false);

  let status = 'FAIL';
  let detail = 'No Filters & Sort button or panel found';

  if (sortComboboxVisible) {
    // Desktop: sidebar is always visible, interact with Sort combobox
    await sortCombobox.click();
    await page.waitForTimeout(500);
    await screenshot(page, '09-filters-sort-open');

    const options = page.locator('[role="option"]');
    const optionCount = await options.count();
    status = optionCount > 0 ? 'PASS' : 'FAIL';
    detail = `Desktop Sort combobox opened. Options count: ${optionCount}`;
    // Close it
    await page.keyboard.press('Escape');
  } else if (mobileToggleVisible) {
    await mobileToggle.click();
    await page.waitForTimeout(500);
    await screenshot(page, '09-filters-open-mobile');

    const sortOption = page.locator('[role="combobox"]').first();
    const sortOptionVisible = await sortOption.isVisible().catch(() => false);
    status = sortOptionVisible ? 'PASS' : 'FAIL';
    detail = `Mobile Filters toggle clicked. Sort combobox visible: ${sortOptionVisible}`;
  } else {
    await screenshot(page, '09-filters-not-found');
  }

  console.log(`\nFLOW: Filters & Sort dropdown`);
  console.log(`STATUS: ${status}`);
  console.log(`DETAIL: ${detail}`);
  console.log(`CONSOLE_ERRORS: ${consoleErrors.slice(0, 5).join(' | ') || 'none'}`);
  console.log(`SCREENSHOT: ${SCREENSHOTS_DIR}/08-before-filters.png`);
});

// ─── Flow 5: Marketplace store display ───────────────────────────────────────
test('Flow 5: Marketplace store display on product card', async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  page.on('pageerror', (err) => { consoleErrors.push(`PAGE ERROR: ${err.message}`); });

  await page.goto('/compare?q=macbook+air');
  await expect(page.locator('article').first()).toBeVisible({ timeout: 15000 });

  await screenshot(page, '10-product-card-marketplace');

  const firstCard = page.locator('article').first();

  // Check for DE/IT/FR/ES text or flags
  const marketplaceText = firstCard.locator('text=/Amazon.de|Amazon.it|Amazon.fr|Amazon.es|Amazon.co.uk/i');
  const mpTextCount = await marketplaceText.count();

  // Check for any price numbers (€ or numbers with decimal)
  const pricePattern = firstCard.locator('text=/€\\s*\\d|\\d+[.,]\\d+\\s*€/');
  const priceCount = await pricePattern.count();

  // Also check for the column labels Price/Shipping/Total
  const priceLabel = firstCard.locator('text=/Price|Shipping|Total/i');
  const priceLabelCount = await priceLabel.count();

  const status = (mpTextCount > 0 || priceLabelCount > 0) ? 'PASS' : 'FAIL';
  const detail = `Marketplace rows: ${mpTextCount}, Price labels: ${priceLabelCount}, Price numbers: ${priceCount}`;

  console.log(`\nFLOW: Marketplace store display`);
  console.log(`STATUS: ${status}`);
  console.log(`DETAIL: ${detail}`);
  console.log(`CONSOLE_ERRORS: ${consoleErrors.slice(0, 5).join(' | ') || 'none'}`);
  console.log(`SCREENSHOT: ${SCREENSHOTS_DIR}/10-product-card-marketplace.png`);
});

// ─── Flow 6: Second search for "iphone 16" ───────────────────────────────────
test('Flow 6: Search for iphone 16', async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  page.on('pageerror', (err) => { consoleErrors.push(`PAGE ERROR: ${err.message}`); });

  await page.goto('/compare?q=iphone+16');

  let status = 'FAIL';
  let detail = 'No results appeared within 15s';

  try {
    await expect(page.locator('article').first()).toBeVisible({ timeout: 15000 });
    const count = await page.locator('article').count();
    status = 'PASS';
    detail = `${count} product(s) appeared for "iphone 16"`;
  } catch {
    detail = 'Timeout: no article elements appeared within 15s';
  }

  await screenshot(page, '11-iphone-16-results');

  console.log(`\nFLOW: Search for iphone 16`);
  console.log(`STATUS: ${status}`);
  console.log(`DETAIL: ${detail}`);
  console.log(`CONSOLE_ERRORS: ${consoleErrors.slice(0, 5).join(' | ') || 'none'}`);
  console.log(`SCREENSHOT: ${SCREENSHOTS_DIR}/11-iphone-16-results.png`);
});
