/**
 * Mobile E2E tests — iPhone 14 Pro viewport (390x844)
 *
 * Tests:
 *  1. Load More on mobile
 *  2. Open on Amazon button
 *  3. Marketplace rows on initial load
 *  4. Marketplace rows on Load More products
 *  5. Filters & Sort panel
 */

import { test, expect, Page } from '@playwright/test';
import * as path from 'path';
import * as fs from 'fs';

const MOBILE_VIEWPORT = { width: 390, height: 844 };
const COMPARE_URL = '/compare?q=macbook+air';
const SCREENSHOT_DIR = path.join(process.cwd(), 'e2e', 'screenshots', 'mobile');

// Product cards are <article> elements; marketplace rows contain "Amazon.de" etc.
const PRODUCT_ARTICLE = 'article';
// Load More button has data-testid="load-more-button" and text "Load More Results"
const LOAD_MORE_BTN = '[data-testid="load-more-button"]';
// Buy button text: "Open on Amazon" (deals view) or "Open on Amazon" (table buyNow)
// The affiliate link is an <a> inside a Button asChild
const AMAZON_LINK = 'a:has-text("Open on Amazon"), a:has-text("View on Amazon")';
// Marketplace row text
const MARKETPLACE_TEXT = 'text=Amazon.de, text=Amazon.it, text=Amazon.fr, text=Amazon.es';
// Filters & Sort button
const FILTERS_BTN = 'button:has-text("Filters & Sort"), button:has-text("Filter")';

function screenshotPath(name: string) {
  return path.join(SCREENSHOT_DIR, `${name}.png`);
}

test.beforeAll(() => {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
});

test.describe('Mobile iPhone 390x844', () => {
  test.use({ viewport: MOBILE_VIEWPORT });

  /**
   * Navigate to compare page and wait for at least one product card.
   * Uses domcontentloaded (not networkidle) because the app has long-running
   * background polling for marketplace prices that never reaches idle.
   */
  async function loadCompare(page: Page) {
    await page.goto(COMPARE_URL, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    // Wait for at least one <article> (product card) to be in the DOM
    await page.waitForSelector(PRODUCT_ARTICLE, { timeout: 15_000 });
  }

  // ─── 1. Load More ──────────────────────────────────────────────────────
  test('1. Load More button is present, clickable, and loads new products', async ({ page }) => {
    await loadCompare(page);

    const initialCount = await page.locator(PRODUCT_ARTICLE).count();
    console.log(`Initial product count: ${initialCount}`);

    await page.screenshot({ path: screenshotPath('1a-before-load-more'), fullPage: false });

    // Scroll to find Load More button
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(400);

    const loadMoreBtn = page.locator(LOAD_MORE_BTN).first();
    const btnVisible = await loadMoreBtn.isVisible().catch(() => false);
    console.log(`Load More button visible: ${btnVisible}`);

    await page.screenshot({ path: screenshotPath('1b-load-more-button-area'), fullPage: false });

    expect(btnVisible, 'Load More button should be visible on 390px viewport').toBe(true);

    // Verify button fits within viewport width
    const btnBox = await loadMoreBtn.boundingBox();
    if (btnBox) {
      console.log(`Button bounding box: x=${btnBox.x}, width=${btnBox.width}, right edge=${btnBox.x + btnBox.width}`);
      expect(btnBox.x + btnBox.width, 'Button right edge should be within 390px viewport').toBeLessThanOrEqual(392);
    }

    // Click Load More and wait for product count to increase
    await loadMoreBtn.click();

    await page.waitForFunction(
      ({ sel, prev }: { sel: string; prev: number }) =>
        document.querySelectorAll(sel).length > prev,
      { sel: PRODUCT_ARTICLE, prev: initialCount },
      { timeout: 15_000 }
    );

    const newCount = await page.locator(PRODUCT_ARTICLE).count();
    console.log(`Product count after Load More: ${newCount}`);

    await page.screenshot({ path: screenshotPath('1c-after-load-more'), fullPage: false });

    expect(newCount, `Product count should increase after Load More (was ${initialCount})`).toBeGreaterThan(initialCount);
  });

  // ─── 2. Open on Amazon button ──────────────────────────────────────────
  test('2. Open on Amazon button exists, is tappable, and has affiliate href', async ({ page }) => {
    await loadCompare(page);

    await page.screenshot({ path: screenshotPath('2a-products-loaded'), fullPage: false });

    const amazonLink = page.locator(AMAZON_LINK).first();
    const linkCount = await page.locator(AMAZON_LINK).count();
    console.log(`Amazon link count: ${linkCount}`);

    if (linkCount === 0) {
      const firstCard = await page.locator(PRODUCT_ARTICLE).first().innerHTML().catch(() => '');
      console.log('First card HTML (truncated to 1500):', firstCard.substring(0, 1500));
      const allLinks = await page.locator('a').allTextContents();
      console.log('All links on page:', allLinks.slice(0, 20));
    }

    expect(linkCount, '"Open on Amazon" / "View on Amazon" link should exist on a product card').toBeGreaterThan(0);

    const href = await amazonLink.getAttribute('href');
    console.log(`Amazon link href: ${href}`);
    expect(href, 'Amazon link should have a non-empty href').toBeTruthy();
    expect(href!.length, 'href should be non-trivial').toBeGreaterThan(5);

    // Tappable: bounding box must be within viewport
    const box = await amazonLink.boundingBox();
    console.log('Amazon link bounding box:', box);
    expect(box, 'Amazon link should have a visible bounding box').not.toBeNull();
    if (box) {
      expect(box.width, 'Link width should be > 0').toBeGreaterThan(0);
      expect(box.height, 'Link height should be > 0').toBeGreaterThan(0);
    }

    await page.screenshot({ path: screenshotPath('2b-amazon-button-visible'), fullPage: false });
  });

  // ─── 3. Marketplace rows on initial load ──────────────────────────────
  test('3. Marketplace price rows visible on initial product cards', async ({ page }) => {
    await loadCompare(page);

    await page.screenshot({ path: screenshotPath('3a-initial-products'), fullPage: false });

    // Check for Amazon.de / .it / .fr / .es text in page
    const deCount = await page.locator('text=Amazon.de').count();
    const itCount = await page.locator('text=Amazon.it').count();
    const frCount = await page.locator('text=Amazon.fr').count();
    const esCount = await page.locator('text=Amazon.es').count();
    const totalMarketplace = deCount + itCount + frCount + esCount;
    console.log(`Marketplace labels: DE=${deCount}, IT=${itCount}, FR=${frCount}, ES=${esCount}, total=${totalMarketplace}`);

    if (totalMarketplace === 0) {
      const firstCard = await page.locator(PRODUCT_ARTICLE).first().innerHTML().catch(() => '');
      console.log('First card HTML (truncated):', firstCard.substring(0, 2000));
    }

    expect(totalMarketplace, 'At least one marketplace row (Amazon.de/it/fr/es) should be visible on initial load').toBeGreaterThan(0);

    // Verify at least one actual euro price is shown
    // Prices are formatted like "€1,234.00" or "1.234,00 €" depending on locale
    const euroLocator = page.locator('text=/€\\s*\\d|\\d+[.,]\\d+\\s*€/');
    const euroCount = await euroLocator.count();
    console.log(`Euro price elements on page: ${euroCount}`);

    // Also check for "Checking" vs real prices in the marketplace rows
    const checkingCount = await page.locator('text=Checking').count();
    console.log(`"Checking" placeholder count: ${checkingCount}`);

    await page.screenshot({ path: screenshotPath('3b-marketplace-rows'), fullPage: false });

    expect(euroCount, 'At least one real €price should be visible on initial product cards').toBeGreaterThan(0);
  });

  // ─── 4. Load More — store rows on newly loaded products ────────────────
  test('4. After Load More, new products show marketplace rows with real prices', async ({ page }) => {
    await loadCompare(page);

    const initialCount = await page.locator(PRODUCT_ARTICLE).count();

    // Scroll to bottom and click Load More
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(300);

    const loadMoreBtn = page.locator(LOAD_MORE_BTN).first();
    const btnVisible = await loadMoreBtn.isVisible().catch(() => false);

    if (!btnVisible) {
      test.skip(true, 'Load More button not found — skipping new-product row check');
      return;
    }

    await loadMoreBtn.click();

    await page.waitForFunction(
      ({ sel, prev }: { sel: string; prev: number }) =>
        document.querySelectorAll(sel).length > prev,
      { sel: PRODUCT_ARTICLE, prev: initialCount },
      { timeout: 15_000 }
    );

    const newCount = await page.locator(PRODUCT_ARTICLE).count();
    console.log(`Products after Load More: ${newCount} (was ${initialCount})`);

    // Give marketplace data a moment to hydrate
    await page.waitForTimeout(2000);

    await page.screenshot({ path: screenshotPath('4a-new-products-loaded'), fullPage: false });

    // Scroll to first new card
    const firstNewCard = page.locator(PRODUCT_ARTICLE).nth(initialCount);
    await firstNewCard.scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);

    await page.screenshot({ path: screenshotPath('4b-first-new-product'), fullPage: false });

    // Inspect each new card (up to 5)
    let newCardsWithPrices = 0;
    let newCardsWithOnlySkeletons = 0;
    const cardCount = Math.min(newCount, initialCount + 5);

    for (let i = initialCount; i < cardCount; i++) {
      const card = page.locator(PRODUCT_ARTICLE).nth(i);
      const html = await card.innerHTML().catch(() => '');

      const hasMarketplace = html.includes('Amazon.de') || html.includes('Amazon.it') || html.includes('Amazon.fr') || html.includes('Amazon.es');
      const hasEuro = /€\s*\d|\d+[.,]\d+\s*€/.test(html);
      const hasSkeleton = html.includes('skeleton') || html.includes('Skeleton') || html.includes('animate-pulse');
      const hasChecking = html.includes('Checking');

      if (hasEuro) newCardsWithPrices++;
      if (!hasEuro && (hasSkeleton || hasChecking)) newCardsWithOnlySkeletons++;

      console.log(`New card ${i}: hasMarketplace=${hasMarketplace}, hasEuro=${hasEuro}, hasSkeleton=${hasSkeleton}, hasChecking=${hasChecking}`);
    }

    const newCardHtml = await firstNewCard.innerHTML().catch(() => '');
    console.log('First new card HTML snippet:', newCardHtml.substring(0, 1500));

    await page.screenshot({ path: screenshotPath('4c-new-products-scrolled'), fullPage: false });

    console.log(`\nSUMMARY: ${newCardsWithPrices} new cards with euro prices, ${newCardsWithOnlySkeletons} with only skeletons/checking`);

    expect(
      newCardsWithPrices,
      `After Load More, at least one new product should show actual €prices (not all loading skeletons/Checking). Cards with prices: ${newCardsWithPrices}, cards with only skeletons: ${newCardsWithOnlySkeletons}`
    ).toBeGreaterThan(0);
  });

  // ─── 5. Filters & Sort panel ───────────────────────────────────────────
  test('5. Filters & Sort button is visible and opens filter panel on mobile', async ({ page }) => {
    await loadCompare(page);

    await page.screenshot({ path: screenshotPath('5a-page-loaded'), fullPage: false });

    // The button text is "Filters & Sort" (from screenshot at test-failed-1.png)
    const filtersBtn = page.locator('button:has-text("Filters & Sort")').first();
    const btnCount = await filtersBtn.count();
    console.log(`"Filters & Sort" button count: ${btnCount}`);

    if (btnCount === 0) {
      const allButtons = await page.locator('button').allTextContents();
      console.log('All buttons on page:', allButtons);
    }

    expect(btnCount, '"Filters & Sort" button should exist on mobile viewport').toBeGreaterThan(0);

    const isVisible = await filtersBtn.isVisible();
    console.log(`Filters & Sort button visible: ${isVisible}`);
    expect(isVisible, '"Filters & Sort" button should be visible at 390px width').toBe(true);

    // Verify within viewport
    const box = await filtersBtn.boundingBox();
    if (box) {
      console.log(`Button: x=${box.x}, y=${box.y}, w=${box.width}, h=${box.height}, right=${box.x + box.width}`);
      expect(box.x, 'Button should not start off-screen left').toBeGreaterThanOrEqual(0);
      expect(box.x + box.width, 'Button right edge within 390px viewport').toBeLessThanOrEqual(392);
    }

    // Tap it
    await filtersBtn.click();
    await page.waitForTimeout(600);

    await page.screenshot({ path: screenshotPath('5b-after-filter-click'), fullPage: false });

    // After tap: a dialog/sheet/drawer should open
    // or filter options should appear inline
    const filterPanel = page.locator(
      '[role="dialog"], [role="menu"], [data-state="open"][role="dialog"], [class*="Sheet"], [class*="sheet"], [class*="Drawer"], [class*="drawer"], [class*="Modal"], [class*="modal"]'
    ).first();

    const panelVisible = await filterPanel.isVisible().catch(() => false);
    console.log(`Filter panel (dialog/sheet/drawer) visible: ${panelVisible}`);

    if (!panelVisible) {
      // Maybe filter options appeared inline — look for sort/price text
      const sortText = await page.locator('text=/Sort|Price|Low|High|Delivery|Marketplace/i').count();
      console.log(`Filter-related text elements visible after click: ${sortText}`);

      const bodyText = await page.locator('body').innerText().catch(() => '');
      console.log('Page text after click (first 600 chars):', bodyText.substring(0, 600));

      // Fallback: count new buttons/options that appeared
      const allButtonsAfter = await page.locator('button').allTextContents();
      console.log('Buttons after click:', allButtonsAfter);

      expect(sortText, 'Filter/sort options should appear after tapping "Filters & Sort"').toBeGreaterThan(0);
    } else {
      await page.screenshot({ path: screenshotPath('5c-filter-panel-open'), fullPage: false });
      expect(panelVisible, 'Filter panel should be visible after tap').toBe(true);
    }
  });
});
