/**
 * Investigation: "Open on Amazon" and "Recheck" button behaviors
 *
 * Task 1 — Open on Amazon does nothing
 * Task 2 — Recheck button does nothing
 * Task 3 — Affiliate redirect URL resolution
 */
import { test, expect, type Page } from '@playwright/test';
import { fileURLToPath } from 'url';
import * as path from 'path';
import * as fs from 'fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SCREENSHOTS_DIR = path.join(__dirname, '../test-results/investigation');

function ensureDir(dir: string) {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

async function captureConsoleErrors(page: Page): Promise<string[]> {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(`[pageerror] ${err.message}`));
  return errors;
}

test.describe('Button investigation — /compare?q=xbox', () => {
  test.beforeAll(() => ensureDir(SCREENSHOTS_DIR));

  test('Task 1 — Open on Amazon button: href, disabled state, click behaviour', async ({ page, context }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
    page.on('pageerror', (err) => consoleErrors.push(`[pageerror] ${err.message}`));

    // Navigate and wait for products
    await page.goto('/compare?q=xbox');

    // Wait up to 10s for at least one price row to appear
    await page.waitForSelector('[class*="rounded border bg-card"]', { timeout: 10_000 }).catch(() => null);
    // Also wait for network idle so affiliate URLs have been fetched
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => null);

    // Full-page screenshot after load
    await page.screenshot({
      path: path.join(SCREENSHOTS_DIR, '01-compare-page-loaded.png'),
      fullPage: true,
    });

    // --- Locate all "Open on Amazon" / buy-now buttons ---
    // The button text comes from t('table.buyNow') which is 'Open on Amazon' in en locale.
    // The component renders: <a href={affiliateUrl} ...><ExternalLink/>{t('table.buyNow')}</a>
    // wrapped inside a <Button asChild>.
    const buyBtns = page.locator('a[href*="/api/affiliate/redirect"]');
    const buyBtnCount = await buyBtns.count();
    console.log(`Found ${buyBtnCount} affiliate redirect anchor(s)`);

    // Also check for buttons with matching text
    const textBtns = page.getByRole('link', { name: /open on amazon/i });
    const textBtnCount = await textBtns.count();
    console.log(`Buttons matching "Open on Amazon" text: ${textBtnCount}`);

    // Snapshot of all hrefs found
    const hrefs: string[] = [];
    for (let i = 0; i < buyBtnCount; i++) {
      const href = await buyBtns.nth(i).getAttribute('href');
      const isDisabled = await buyBtns.nth(i).getAttribute('disabled');
      const ariaDisabled = await buyBtns.nth(i).getAttribute('aria-disabled');
      console.log(`Button[${i}] href="${href}" disabled="${isDisabled}" aria-disabled="${ariaDisabled}"`);
      if (href) hrefs.push(href);
    }

    if (buyBtnCount === 0) {
      // No affiliate URLs rendered — urlsLoading still true, or no canOpen prices
      console.log('NO AFFILIATE ANCHOR FOUND — checking urlsLoading state');

      // Check for ghost "Recheck" buttons (they always render when canOpen=true)
      const recheckBtns = page.getByRole('button', { name: /recheck/i });
      const recheckCount = await recheckBtns.count();
      console.log(`Recheck buttons found: ${recheckCount}`);

      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, '01b-no-affiliate-anchor.png'),
        fullPage: true,
      });

      // Log all buttons present
      const allBtns = page.getByRole('button');
      const allBtnCount = await allBtns.count();
      console.log(`Total buttons on page: ${allBtnCount}`);
      for (let i = 0; i < Math.min(allBtnCount, 20); i++) {
        const txt = await allBtns.nth(i).textContent();
        console.log(`  btn[${i}]: "${txt?.trim()}"`);
      }

      // Log all anchors
      const allAnchors = page.locator('a');
      const anchorCount = await allAnchors.count();
      console.log(`Total anchors: ${anchorCount}`);
      for (let i = 0; i < Math.min(anchorCount, 20); i++) {
        const txt = await allAnchors.nth(i).textContent();
        const href = await allAnchors.nth(i).getAttribute('href');
        console.log(`  a[${i}]: "${txt?.trim()}" href="${href}"`);
      }
    } else {
      // Click the first affiliate link — watch for new tab
      const [newPage] = await Promise.all([
        context.waitForEvent('page', { timeout: 3000 }).catch(() => null),
        buyBtns.first().click(),
      ]);

      if (newPage) {
        console.log(`NEW TAB OPENED: ${newPage.url()}`);
        await newPage.screenshot({
          path: path.join(SCREENSHOTS_DIR, '02-new-tab-after-click.png'),
        });
      } else {
        console.log('NO NEW TAB — click did not open a new page');
      }

      // Check for StaleClickGate dialog
      const dialog = page.locator('[role="alertdialog"]');
      const dialogVisible = await dialog.isVisible().catch(() => false);
      console.log(`StaleClickGate dialog visible: ${dialogVisible}`);

      if (dialogVisible) {
        await page.screenshot({
          path: path.join(SCREENSHOTS_DIR, '03-stale-click-gate-dialog.png'),
          fullPage: false,
        });
        // Find the primary/action button
        const dialogBtns = dialog.getByRole('button');
        const dialogBtnCount = await dialogBtns.count();
        for (let i = 0; i < dialogBtnCount; i++) {
          const txt = await dialogBtns.nth(i).textContent();
          const cls = await dialogBtns.nth(i).getAttribute('class');
          console.log(`  Dialog btn[${i}]: "${txt?.trim()}" class="${cls}"`);
        }
        // Also check links inside dialog (AlertDialogAction asChild renders <a>)
        const dialogLinks = dialog.locator('a');
        const dlinkCount = await dialogLinks.count();
        for (let i = 0; i < dlinkCount; i++) {
          const txt = await dialogLinks.nth(i).textContent();
          const href = await dialogLinks.nth(i).getAttribute('href');
          console.log(`  Dialog link[${i}]: "${txt?.trim()}" href="${href}"`);
        }
      }
    }

    console.log('Console errors:', consoleErrors);
    await page.screenshot({
      path: path.join(SCREENSHOTS_DIR, '04-after-click-state.png'),
      fullPage: true,
    });
  });

  test('Task 2 — Recheck button: spinner, network request, error', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
    page.on('pageerror', (err) => consoleErrors.push(`[pageerror] ${err.message}`));

    const networkRequests: string[] = [];
    page.on('request', (req) => {
      if (req.url().includes('/api/')) networkRequests.push(`${req.method()} ${req.url()}`);
    });
    page.on('response', (res) => {
      if (res.url().includes('/api/')) {
        networkRequests.push(`  -> ${res.status()} ${res.url()}`);
      }
    });

    await page.goto('/compare?q=xbox');
    await page.waitForSelector('[class*="rounded border bg-card"]', { timeout: 10_000 }).catch(() => null);
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => null);

    // Find the recheck button
    const recheckBtn = page.getByRole('button', { name: /price different\? recheck/i }).first();
    const recheckBtnAlt = page.getByRole('button', { name: /recheck/i }).first();
    const target = (await recheckBtn.count()) > 0 ? recheckBtn : recheckBtnAlt;

    const recheckCount = await target.count();
    console.log(`Recheck buttons found: ${recheckCount}`);

    if (recheckCount > 0) {
      const isDisabled = await target.isDisabled();
      const btnText = await target.textContent();
      console.log(`Recheck button text: "${btnText?.trim()}" disabled: ${isDisabled}`);

      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, '05-before-recheck-click.png'),
      });

      // Click and immediately check for spinner / text change
      await target.click();

      // Brief wait for any spinner state
      await page.waitForTimeout(500);

      const btnTextAfter = await target.textContent().catch(() => '<gone>');
      console.log(`Recheck button text AFTER click: "${btnTextAfter?.trim()}"`);

      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, '06-after-recheck-click.png'),
      });

      // Wait a bit more for any async settling
      await page.waitForTimeout(2000);

      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, '07-recheck-settled.png'),
      });
    } else {
      console.log('NO RECHECK BUTTON FOUND');
      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, '05-no-recheck-button.png'),
        fullPage: true,
      });
    }

    console.log('Network requests during recheck:', networkRequests);
    console.log('Console errors:', consoleErrors);
  });

  test('Task 3 — Navigate to affiliate redirect URL directly', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });

    await page.goto('/compare?q=xbox');
    await page.waitForSelector('[class*="rounded border bg-card"]', { timeout: 10_000 }).catch(() => null);
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => null);

    const buyBtns = page.locator('a[href*="/api/affiliate/redirect"]');
    const count = await buyBtns.count();
    console.log(`Affiliate redirect anchors found: ${count}`);

    if (count > 0) {
      const href = await buyBtns.first().getAttribute('href');
      console.log(`First affiliate href: ${href}`);

      if (href) {
        // Navigate directly (same tab) and follow redirects
        const response = await page.goto(href, { waitUntil: 'commit' });
        const finalUrl = page.url();
        const status = response?.status();
        console.log(`Redirect status: ${status}`);
        console.log(`Final URL after redirect: ${finalUrl}`);

        await page.screenshot({
          path: path.join(SCREENSHOTS_DIR, '08-after-redirect.png'),
        });
      }
    } else {
      console.log('No affiliate URLs found — cannot test redirect');
      await page.screenshot({
        path: path.join(SCREENSHOTS_DIR, '08-no-affiliate-url.png'),
        fullPage: true,
      });
    }

    console.log('Console errors:', consoleErrors);
  });
});
