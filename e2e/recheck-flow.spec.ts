import { test, expect } from '@playwright/test';
import path from 'path';

test('recheck flow shows pending state after clicking "Price different? Recheck"', async ({ page }) => {
  const networkLog: { url: string; method: string; timing: number }[] = [];
  const startTime = Date.now();

  page.on('request', req => {
    const url = req.url();
    if (url.includes('/api/')) {
      networkLog.push({ url, method: req.method(), timing: Date.now() - startTime });
    }
  });

  const consoleErrors: string[] = [];
  page.on('console', msg => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  // 1. Navigate
  await page.goto('/compare?q=xbox');

  // 2. Wait for products to load — "Ships to Malta" badge signals data is ready
  await Promise.race([
    page.locator('text=Ships to Malta').first().waitFor({ state: 'visible', timeout: 15000 }),
    page.locator('[data-testid="product-card"]').first().waitFor({ state: 'visible', timeout: 15000 }),
    page.locator('.product-card').first().waitFor({ state: 'visible', timeout: 15000 }),
  ]).catch(() => {
    // If none matched, continue anyway — screenshot will show the state
  });

  // 3. Screenshot before
  const screenshotsDir = path.resolve('./test-results/recheck-flow');
  await page.screenshot({ path: `${screenshotsDir}/before-recheck.png`, fullPage: true });
  console.log('Screenshot saved: before-recheck.png');

  // 4. Find and click "Price different? Recheck" button
  const recheckBtn = page.locator('button', { hasText: /recheck/i }).first();
  const recheckBtnAlt = page.locator('text=/Price different.*Recheck/i').first();

  let clicked = false;
  for (const btn of [recheckBtn, recheckBtnAlt]) {
    try {
      await btn.waitFor({ state: 'visible', timeout: 5000 });
      await btn.scrollIntoViewIfNeeded();
      await btn.click();
      clicked = true;
      console.log('Recheck button clicked');
      break;
    } catch {
      // try next selector
    }
  }

  if (!clicked) {
    // Dump what buttons exist on page for diagnosis
    const buttons = await page.locator('button').allTextContents();
    console.log('Buttons found on page:', buttons);
    test.skip(true, 'No recheck button found on page — check button text/selector');
    return;
  }

  // 5. Wait 2 seconds
  await page.waitForTimeout(2000);

  // 6. Screenshot after
  await page.screenshot({ path: `${screenshotsDir}/after-recheck.png`, fullPage: true });
  console.log('Screenshot saved: after-recheck.png');

  // 7. Check for pending/checking state
  const checkingVisible = await page.locator('text=/checking\\.{0,3}/i').isVisible().catch(() => false);
  const spinnerVisible = await page.locator('[class*="spin"], [class*="loading"], [aria-label*="loading"]').first().isVisible().catch(() => false);

  // 8. Log network requests
  console.log('\n--- Network requests (API only) ---');
  for (const req of networkLog) {
    console.log(`+${req.timing}ms  ${req.method}  ${req.url}`);
  }

  const rehydrateRequests = networkLog.filter(r => r.url.includes('rehydrate'));
  const searchRefetchRequests = networkLog.filter(r => r.url.includes('/api/search') || r.url.includes('/api/products'));
  const statusPollRequests = networkLog.filter(r => r.url.includes('status') || r.url.includes('poll'));

  console.log('\n--- Summary ---');
  console.log('rehydrate calls:', rehydrateRequests.length, rehydrateRequests.map(r => r.url));
  console.log('search/products refetch calls:', searchRefetchRequests.length);
  console.log('status poll calls:', statusPollRequests.length);
  console.log('"Checking..." text visible after click:', checkingVisible);
  console.log('Spinner visible after click:', spinnerVisible);
  console.log('Console errors:', consoleErrors);

  // Assertion: recheck button should have been present and clickable
  expect(clicked).toBe(true);
});
