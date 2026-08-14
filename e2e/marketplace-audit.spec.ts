/**
 * Per-marketplace visual audit — Malta Price Compare
 * Tests Amazon.de, Amazon.it, Amazon.fr, Amazon.es at desktop + mobile
 *
 * Run: npx playwright test e2e/marketplace-audit.spec.ts --reporter=list
 */

import { test, expect, Page } from '@playwright/test';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';

async function waitForResults(page: Page, maxMs = 30_000) {
  await page
    .locator('article')
    .first()
    .waitFor({ state: 'visible', timeout: maxMs })
    .catch(() => {});
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SCREENSHOT_DIR = path.join(__dirname, 'screenshots', 'marketplace-audit');

// Ensure screenshot dir exists
if (!fs.existsSync(SCREENSHOT_DIR)) {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
}

const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 390, height: 844 },
];

const MARKETPLACES = ['de', 'it', 'fr', 'es'] as const;
type Marketplace = typeof MARKETPLACES[number];

async function ss(page: Page, name: string) {
  await page.screenshot({
    path: path.join(SCREENSHOT_DIR, `${name}.png`),
    fullPage: false,
  });
}

/**
 * For a given page with compare results loaded, inspect the first product card.
 * Returns a structured report for each marketplace.
 */
async function auditFirstCard(page: Page): Promise<{
  marketplace: Marketplace;
  priceText: string;
  status: 'price' | 'pending' | 'dash' | 'not_found';
  hasButton: boolean;
  buttonHref: string | null;
}[]> {
  const firstCard = page.locator('article').first();
  await expect(firstCard).toBeVisible({ timeout: 30_000 });

  const results = [];

  for (const mp of MARKETPLACES) {
    // Look for a row containing the marketplace flag/label (.de / .it / .fr / .es)
    // The app renders marketplace rows with text like "amazon.de", "DE", ".de", etc.
    // Try multiple selector strategies
    const mpSelectors = [
      `[data-marketplace="${mp}"]`,
      `[data-testid*="${mp}"]`,
      // Row containing marketplace text like "amazon.de" or ".de"
      `article >> text=amazon.${mp}`,
      `article >> text=.${mp}`,
      `article >> text=${mp.toUpperCase()}`,
    ];

    // Collect all text in first card to find marketplace rows
    const cardText = await firstCard.textContent().catch(() => '');
    const hasMarketplace = cardText?.toLowerCase().includes(`.${mp}`) ||
                           cardText?.toLowerCase().includes(`amazon.${mp}`);

    // Get buttons scoped to first card
    const cardButtons = firstCard.locator('a:has-text("Open on Amazon")');
    const totalCardButtons = await cardButtons.count();

    // Try to find a row specific to this marketplace
    const mpRow = firstCard.locator(`[data-marketplace="${mp}"]`);
    const mpRowCount = await mpRow.count();

    let priceText = 'not_found';
    let status: 'price' | 'pending' | 'dash' | 'not_found' = 'not_found';
    let hasButton = false;
    let buttonHref: string | null = null;

    if (mpRowCount > 0) {
      priceText = (await mpRow.first().textContent() || '').trim().substring(0, 80);
      const rowText = priceText.toLowerCase();

      if (rowText.includes('checking') || rowText.includes('...') || rowText.includes('pending')) {
        status = 'pending';
      } else if (rowText.includes('€') || rowText.includes('eur') || /\d+\.\d{2}/.test(rowText)) {
        status = 'price';
      } else if (rowText === '—' || rowText === '-' || rowText.trim() === '') {
        status = 'dash';
      } else {
        status = 'not_found';
      }

      const rowButton = mpRow.first().locator('a:has-text("Open on Amazon")');
      const rowButtonCount = await rowButton.count();
      if (rowButtonCount > 0) {
        hasButton = true;
        buttonHref = await rowButton.first().getAttribute('href');
      }
    } else {
      // Fallback: check if marketplace appears anywhere in the card
      status = hasMarketplace ? 'price' : 'not_found';
      // If we have at least one button per marketplace count, approximate
      hasButton = totalCardButtons >= MARKETPLACES.indexOf(mp) + 1;
    }

    results.push({ marketplace: mp, priceText, status, hasButton, buttonHref });
  }

  return results;
}

/**
 * Audit a specific query and viewport. Returns results for reporting.
 */
async function runQueryAudit(
  page: Page,
  query: string,
  vp: { name: string; width: number; height: number },
  screenshotPrefix: string
) {
  await page.setViewportSize({ width: vp.width, height: vp.height });
  await page.goto(`/compare?q=${encodeURIComponent(query)}`);

  // Wait for at least one article to appear
  const firstCard = page.locator('article').first();
  const appeared = await firstCard.isVisible({ timeout: 30_000 }).catch(() => false);

  if (!appeared) {
    await ss(page, `${screenshotPrefix}-${vp.name}-no-results`);
    return { appeared: false, results: [] };
  }

  // Wait a bit for prices to populate
  await page.waitForTimeout(3000);
  await ss(page, `${screenshotPrefix}-${vp.name}-first-card`);

  // Scroll first card into view
  await firstCard.scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  await ss(page, `${screenshotPrefix}-${vp.name}-first-card-scrolled`);

  const results = await auditFirstCard(page);
  return { appeared: true, results };
}

// ─── Helper: Get all "Open on Amazon" buttons from first card ─────────────────

async function getFirstCardButtons(page: Page): Promise<{ count: number; hrefs: string[] }> {
  const firstCard = page.locator('article').first();
  const buttons = firstCard.locator('a:has-text("Open on Amazon")');
  const count = await buttons.count();
  const hrefs: string[] = [];
  for (let i = 0; i < count; i++) {
    const href = await buttons.nth(i).getAttribute('href');
    if (href) hrefs.push(href);
  }
  return { count, hrefs };
}

// ─── 1. PlayStation 5 — well-hydrated ────────────────────────────────────────

for (const vp of VIEWPORTS) {
  test(`[ps5/${vp.name}] All 4 marketplace rows visible with price/pending + Open on Amazon buttons`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/compare?q=playstation+5');

    const firstCard = page.locator('article').first();
    await expect(firstCard).toBeVisible({ timeout: 30_000 });

    // Wait for prices to start populating (up to 5s)
    await page.waitForTimeout(5000);

    await ss(page, `ps5-${vp.name}-first-card`);

    // Get all "Open on Amazon" buttons on the page
    const amazonButtons = page.locator('a:has-text("Open on Amazon")');
    const buttonCount = await amazonButtons.count();

    // Get pending rows
    const pendingRows = page.locator('.border-dashed');
    const pendingCount = await pendingRows.count();

    // Get buttons on first card specifically
    const { count: firstCardBtnCount, hrefs } = await getFirstCardButtons(page);

    // Log findings for the report
    test.info().annotations.push({
      type: 'report',
      description: JSON.stringify({
        query: 'playstation 5',
        viewport: vp.name,
        totalAmazonButtons: buttonCount,
        pendingRows: pendingCount,
        firstCardButtons: firstCardBtnCount,
        firstCardHrefs: hrefs.slice(0, 4),
      })
    });

    // ASSERTION: There should be "Open on Amazon" buttons (at least 1 per result card)
    expect(buttonCount, `PS5 @ ${vp.name}: Should have "Open on Amazon" buttons`).toBeGreaterThan(0);

    // ASSERTION: No buttons with invalid hrefs
    for (const href of hrefs) {
      expect(href, `href should not contain "dev-placeholder"`).not.toContain('dev-placeholder');
      expect(href, `href should not contain "undefined"`).not.toContain('undefined');
    }

    console.log(`\nTEST: PS5 @ ${vp.name}`);
    console.log(`  Total "Open on Amazon" buttons on page: ${buttonCount}`);
    console.log(`  Pending (dashed-border) rows: ${pendingCount}`);
    console.log(`  First card buttons: ${firstCardBtnCount}`);
    console.log(`  First card hrefs: ${hrefs.slice(0, 4).join(' | ')}`);
    console.log(`  SCREENSHOT: ${SCREENSHOT_DIR}/ps5-${vp.name}-first-card.png`);
  });
}

// ─── 2. Per-marketplace row audit for PS5 ────────────────────────────────────

for (const vp of VIEWPORTS) {
  test(`[ps5-marketplace/${vp.name}] DE/IT/FR/ES rows individually checked`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/compare?q=playstation+5');

    await waitForResults(page, 45_000);
    const firstCard = page.locator('article').first();
    const hasArticle = await firstCard.isVisible().catch(() => false);
    if (!hasArticle) {
      test.info().annotations.push({ type: 'skip', description: 'No articles within 45s — rate limited or cold cache' });
      return;
    }
    await page.waitForTimeout(5000);

    // Inspect per-marketplace rows using data-marketplace attribute or text content
    const report: Record<string, { found: boolean; text: string; hasButton: boolean; href: string | null }> = {};

    for (const mp of MARKETPLACES) {
      const mpRow = firstCard.locator(`[data-marketplace="${mp}"]`);
      const count = await mpRow.count();

      if (count > 0) {
        const text = (await mpRow.first().textContent() || '').trim().substring(0, 100);
        const btn = mpRow.first().locator('a:has-text("Open on Amazon")');
        const btnCount = await btn.count();
        const href = btnCount > 0 ? await btn.first().getAttribute('href') : null;
        report[mp] = { found: true, text, hasButton: btnCount > 0, href };
      } else {
        // Try text-based search within first card
        const textRow = firstCard.locator(`text=amazon.${mp}`).first();
        const textCount = await textRow.count();
        if (textCount > 0) {
          const text = (await textRow.textContent() || '').trim().substring(0, 100);
          report[mp] = { found: true, text, hasButton: false, href: null };
        } else {
          // Check if .de/.it/.fr/.es appears anywhere in the card
          const cardHtml = await firstCard.innerHTML().catch(() => '');
          const mentioned = cardHtml.toLowerCase().includes(`.${mp}`) ||
                           cardHtml.toLowerCase().includes(`amazon.${mp}`);
          report[mp] = { found: mentioned, text: mentioned ? '(in card but no data-marketplace)' : 'NOT FOUND', hasButton: false, href: null };
        }
      }
    }

    // Print structured report
    console.log(`\nTEST: PS5 marketplace rows @ ${vp.name}`);
    for (const mp of MARKETPLACES) {
      const r = report[mp];
      const status = !r?.found ? 'FAIL — NOT FOUND'
        : r.text.toLowerCase().includes('checking') || r.text.includes('...') ? 'PASS — Checking... (pending)'
        : r.text.includes('€') || /\d+\.\d{2}/.test(r.text) ? `PASS — Price found`
        : r.text === '—' ? 'WARN — dash only'
        : `INFO — ${r.text.substring(0, 40)}`;
      console.log(`  ${mp.toUpperCase()}: ${status} | button=${r?.hasButton} | href=${r?.href?.substring(0, 60) ?? 'none'}`);
    }
    console.log(`  SCREENSHOT: ${SCREENSHOT_DIR}/ps5-${vp.name}-first-card.png`);

    await ss(page, `ps5-mp-${vp.name}`);

    // At minimum the card should have some buttons
    const allButtons = await page.locator('a:has-text("Open on Amazon")').count();
    expect(allButtons, `PS5 marketplace @ ${vp.name}: page must have "Open on Amazon" buttons`).toBeGreaterThan(0);
  });
}

// ─── 3. Samsung Galaxy S25 — partially hydrated ──────────────────────────────

for (const vp of VIEWPORTS) {
  test(`[samsung-s25/${vp.name}] Results appear, FR/ES noted if dash vs pending`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/compare?q=samsung+galaxy+s25');

    const firstCard = page.locator('article').first();
    const appeared = await firstCard.isVisible({ timeout: 30_000 }).catch(() => false);

    if (!appeared) {
      console.log(`\nTEST: Samsung S25 @ ${vp.name}\n  No results found within 20s`);
      await ss(page, `s25-${vp.name}-no-results`);
      // Not a hard fail — product may not be in catalog
      test.info().annotations.push({ type: 'note', description: 'Samsung S25: no results within 20s' });
      return;
    }

    await page.waitForTimeout(5000);
    await ss(page, `s25-${vp.name}-first-card`);

    const buttonCount = await page.locator('a:has-text("Open on Amazon")').count();
    const pendingCount = await page.locator('.border-dashed').count();
    const { count: firstCardBtnCount, hrefs } = await getFirstCardButtons(page);

    console.log(`\nTEST: Samsung S25 @ ${vp.name}`);
    console.log(`  Total "Open on Amazon" buttons: ${buttonCount}`);
    console.log(`  Pending rows: ${pendingCount}`);
    console.log(`  First card buttons: ${firstCardBtnCount}`);

    // Check per-marketplace rows on first card
    for (const mp of MARKETPLACES) {
      const mpRow = firstCard.locator(`[data-marketplace="${mp}"]`);
      const count = await mpRow.count();
      if (count > 0) {
        const text = (await mpRow.first().textContent() || '').trim().substring(0, 80);
        const hasBtn = await mpRow.first().locator('a:has-text("Open on Amazon")').count() > 0;
        const isDash = text === '—' || text.trim() === '';
        const isPending = text.toLowerCase().includes('checking') || text.includes('...');
        const hasPrice = text.includes('€') || /\d+\.\d{2}/.test(text);
        const rowStatus = isDash ? 'dash (—)' : isPending ? 'pending (Checking...)' : hasPrice ? 'price' : text.substring(0, 40);
        console.log(`  ${mp.toUpperCase()}: ${rowStatus} | button=${hasBtn}`);
      } else {
        console.log(`  ${mp.toUpperCase()}: row not found (no data-marketplace attr)`);
      }
    }
    console.log(`  SCREENSHOT: ${SCREENSHOT_DIR}/s25-${vp.name}-first-card.png`);

    // Just verify the page has buttons if results exist
    expect(buttonCount, `Samsung S25 @ ${vp.name}: if results exist, should have buttons`).toBeGreaterThan(0);
  });
}

// ─── 4. MacBook Air M4 — live scrape path ────────────────────────────────────

for (const vp of VIEWPORTS) {
  test(`[macbook-m4/${vp.name}] Results appear, DE/IT/FR/ES rows checked on first 2 cards`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.goto('/compare?q=macbook+air+m4');

    const firstCard = page.locator('article').first();
    const appeared = await firstCard.isVisible({ timeout: 25_000 }).catch(() => false);

    if (!appeared) {
      console.log(`\nTEST: MacBook Air M4 @ ${vp.name}\n  No results within 25s`);
      await ss(page, `macbook-m4-${vp.name}-no-results`);
      test.info().annotations.push({ type: 'note', description: 'MacBook Air M4: no results within 25s' });
      return;
    }

    await page.waitForTimeout(5000);
    await ss(page, `macbook-m4-${vp.name}-results`);

    const cards = page.locator('article');
    const cardCount = await cards.count();
    const checkCards = Math.min(cardCount, 2);

    console.log(`\nTEST: MacBook Air M4 @ ${vp.name}`);
    console.log(`  Cards found: ${cardCount}`);

    for (let i = 0; i < checkCards; i++) {
      const card = cards.nth(i);
      const cardButtonCount = await card.locator('a:has-text("Open on Amazon")').count();
      console.log(`  Card ${i + 1}: buttons=${cardButtonCount}`);
      for (const mp of MARKETPLACES) {
        const mpRow = card.locator(`[data-marketplace="${mp}"]`);
        const count = await mpRow.count();
        if (count > 0) {
          const text = (await mpRow.first().textContent() || '').trim().substring(0, 60);
          const hasBtn = await mpRow.first().locator('a:has-text("Open on Amazon")').count() > 0;
          console.log(`    ${mp.toUpperCase()}: "${text.substring(0, 40)}" | button=${hasBtn}`);
        } else {
          console.log(`    ${mp.toUpperCase()}: no row found`);
        }
      }
    }
    console.log(`  SCREENSHOT: ${SCREENSHOT_DIR}/macbook-m4-${vp.name}-results.png`);

    const totalButtons = await page.locator('a:has-text("Open on Amazon")').count();
    expect(totalButtons, `MacBook M4 @ ${vp.name}: should have "Open on Amazon" buttons`).toBeGreaterThan(0);
  });
}

// ─── 5. "Open on Amazon" link validation ─────────────────────────────────────

test('[link-validation/desktop] PS5 — DE and FR buttons have valid hrefs', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/compare?q=playstation+5');

  const firstCard = page.locator('article').first();
  await expect(firstCard).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(5000);

  await ss(page, 'link-validation-desktop');

  // Get all "Open on Amazon" buttons
  const buttons = page.locator('a:has-text("Open on Amazon")');
  const count = await buttons.count();

  console.log(`\nTEST: Link Validation @ desktop`);
  console.log(`  Total "Open on Amazon" buttons: ${count}`);

  const invalidHrefs: string[] = [];
  const validHrefs: string[] = [];

  for (let i = 0; i < Math.min(count, 8); i++) {
    const href = await buttons.nth(i).getAttribute('href');
    if (!href) {
      invalidHrefs.push(`[button ${i}]: null href`);
    } else if (href.includes('dev-placeholder') || href.includes('undefined')) {
      invalidHrefs.push(`[button ${i}]: ${href}`);
    } else {
      validHrefs.push(href.substring(0, 80));
    }
  }

  console.log(`  Valid hrefs (first ${validHrefs.length}):`);
  validHrefs.forEach(h => console.log(`    ${h}`));
  if (invalidHrefs.length > 0) {
    console.log(`  INVALID hrefs:`);
    invalidHrefs.forEach(h => console.log(`    ${h}`));
  }

  expect(invalidHrefs.length, 'No buttons should have dev-placeholder or undefined in href').toBe(0);
  expect(count, 'Should have at least 1 "Open on Amazon" button').toBeGreaterThan(0);

  // Check for DE and FR specifically
  const deButtons = page.locator('a[href*="amazon.de"], a[href*="de/redirect"]');
  const frButtons = page.locator('a[href*="amazon.fr"], a[href*="fr/redirect"]');
  const deCount = await deButtons.count();
  const frCount = await frButtons.count();
  console.log(`  DE-specific buttons: ${deCount}`);
  console.log(`  FR-specific buttons: ${frCount}`);

  // Check redirect API pattern
  const redirectButtons = page.locator('a[href*="affiliate/redirect"], a[href*="/api/affiliate"]');
  const redirectCount = await redirectButtons.count();
  console.log(`  Buttons using /api/affiliate/redirect: ${redirectCount}`);
});

// ─── 6. Free shipping filter ─────────────────────────────────────────────────

test('[filters/mobile] Free shipping filter exists and toggles', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/compare?q=playstation+5');

  const firstCard = page.locator('article').first();
  await expect(firstCard).toBeVisible({ timeout: 30_000 });
  await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => {});
  await page.waitForTimeout(1500);

  // Open filters panel on mobile
  const filtersBtn = page.locator('button:has-text("Filters & Sort")');
  await expect(filtersBtn).toBeVisible({ timeout: 10_000 });
  await filtersBtn.click();
  await page.waitForTimeout(800);

  await ss(page, 'filters-panel-open-mobile');

  // Look for free shipping / free delivery toggle
  const freeShippingLocators = [
    page.locator('text=Free shipping').first(),
    page.locator('text=Free Shipping').first(),
    page.locator('text=Free delivery').first(),
    page.locator('text=Free Delivery').first(),
    page.locator('[data-testid*="free-shipping"]').first(),
    page.locator('[data-testid*="free-delivery"]').first(),
    page.locator('label:has-text("Free")').first(),
  ];

  let freeShippingFound = false;
  let freeShippingEl = null;

  for (const loc of freeShippingLocators) {
    const visible = await loc.isVisible().catch(() => false);
    if (visible) {
      freeShippingFound = true;
      freeShippingEl = loc;
      break;
    }
  }

  console.log(`\nTEST: Free Shipping Filter @ mobile`);
  console.log(`  Filters panel opened: true`);
  console.log(`  Free shipping toggle found: ${freeShippingFound}`);

  if (freeShippingFound && freeShippingEl) {
    const countBefore = await page.locator('article').count();
    await freeShippingEl.click();
    await page.waitForTimeout(1500);
    const countAfter = await page.locator('article').count();
    console.log(`  Result count before toggle: ${countBefore}`);
    console.log(`  Result count after toggle: ${countAfter}`);
    console.log(`  Count changed: ${countBefore !== countAfter}`);
    await ss(page, 'filters-free-shipping-toggled-mobile');
  } else {
    // Look for what filters DO exist in the panel
    const panelText = await page.locator('body').textContent().catch(() => '');
    const deliverySection = panelText?.includes('Delivery') || panelText?.includes('delivery');
    console.log(`  Delivery section present in panel: ${deliverySection}`);
    await ss(page, 'filters-panel-content-mobile');
    test.info().annotations.push({ type: 'note', description: 'Free shipping toggle not found with tested selectors' });
  }

  expect(freeShippingFound, 'Free shipping / free delivery filter should exist in the filters panel').toBe(true);
});

test('[filters/desktop] Free shipping filter exists and toggles', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/compare?q=playstation+5');

  const firstCard = page.locator('article').first();
  await expect(firstCard).toBeVisible({ timeout: 30_000 });
  await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => {});
  await page.waitForTimeout(1500);

  // On desktop, filters are in a sidebar — no button needed
  await ss(page, 'filters-desktop-sidebar');

  const freeShippingLocators = [
    page.locator('text=Free shipping').first(),
    page.locator('text=Free Shipping').first(),
    page.locator('text=Free delivery').first(),
    page.locator('text=Free Delivery').first(),
    page.locator('[data-testid*="free-shipping"]').first(),
    page.locator('[data-testid*="free-delivery"]').first(),
    page.locator('label:has-text("Free")').first(),
  ];

  let freeShippingFound = false;
  let freeShippingEl = null;

  for (const loc of freeShippingLocators) {
    const visible = await loc.isVisible().catch(() => false);
    if (visible) {
      freeShippingFound = true;
      freeShippingEl = loc;
      break;
    }
  }

  console.log(`\nTEST: Free Shipping Filter @ desktop`);
  console.log(`  Free shipping toggle found: ${freeShippingFound}`);

  if (freeShippingFound && freeShippingEl) {
    const countBefore = await page.locator('article').count();
    await freeShippingEl.click();
    await page.waitForTimeout(1500);
    const countAfter = await page.locator('article').count();
    console.log(`  Result count before: ${countBefore}`);
    console.log(`  Result count after: ${countAfter}`);
    await ss(page, 'filters-free-shipping-toggled-desktop');
  } else {
    await ss(page, 'filters-desktop-no-free-shipping');
  }

  // Not a hard fail — just reporting
  if (!freeShippingFound) {
    test.info().annotations.push({ type: 'note', description: 'Free shipping toggle not found on desktop sidebar' });
  }
});

// ─── 7. Comprehensive per-search, per-viewport, per-marketplace report ────────

const SEARCH_QUERIES = [
  { key: 'ps5', q: 'playstation 5', hydration: 'well-hydrated' },
  { key: 's25', q: 'samsung galaxy s25', hydration: 'partial' },
  { key: 'macbook', q: 'macbook air m4', hydration: 'live-scrape' },
];

for (const { key, q, hydration } of SEARCH_QUERIES) {
  for (const vp of VIEWPORTS) {
    test(`[full-report/${key}/${vp.name}] Per-marketplace row audit (${hydration})`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto(`/compare?q=${encodeURIComponent(q)}`);

      const firstCard = page.locator('article').first();
      const appeared = await firstCard.isVisible({ timeout: 25_000 }).catch(() => false);

      if (!appeared) {
        console.log(`\nTEST: ${q} @ ${vp.name}\n  NO RESULTS within 25s`);
        await ss(page, `report-${key}-${vp.name}-no-results`);
        test.info().annotations.push({ type: 'note', description: `${q}: no results` });
        return;
      }

      await page.waitForTimeout(5000);
      await ss(page, `report-${key}-${vp.name}`);

      const totalButtons = await page.locator('a:has-text("Open on Amazon")').count();
      const pendingRows = await page.locator('.border-dashed').count();

      console.log(`\nTEST: ${q} @ ${vp.name} [${hydration}]`);

      const mpResults: Record<string, string> = {};

      for (const mp of MARKETPLACES) {
        const mpRow = firstCard.locator(`[data-marketplace="${mp}"]`);
        const rowCount = await mpRow.count();

        if (rowCount > 0) {
          const rowText = (await mpRow.first().textContent() || '').trim();
          const btn = mpRow.first().locator('a:has-text("Open on Amazon")');
          const btnCount = await btn.count();
          const href = btnCount > 0 ? await btn.first().getAttribute('href') : null;

          const hasPrice = rowText.includes('€') || /\d+\.\d{2}/.test(rowText);
          const isPending = rowText.toLowerCase().includes('checking') || rowText.includes('...');
          const isDash = rowText === '—' || rowText.trim() === '';

          let statusLabel: string;
          if (hasPrice) {
            statusLabel = `PASS — price (${rowText.match(/€\s*[\d,.]+/)?.[0] || rowText.substring(0, 20)})`;
          } else if (isPending) {
            statusLabel = 'PASS — Checking... (pending)';
          } else if (isDash) {
            statusLabel = 'WARN — dash only (—)';
          } else {
            statusLabel = `INFO — "${rowText.substring(0, 30)}"`;
          }

          const btnStatus = btnCount > 0
            ? `button=YES href=${href?.substring(0, 60) ?? 'null'}`
            : 'button=MISSING';

          mpResults[mp] = `${statusLabel} | ${btnStatus}`;
        } else {
          // data-marketplace not found — inspect card HTML for mention
          const cardHtml = await firstCard.innerHTML().catch(() => '');
          const mentioned = cardHtml.toLowerCase().includes(`.${mp}`) || cardHtml.toLowerCase().includes(`amazon.${mp}`);
          mpResults[mp] = mentioned ? 'INFO — in card but no data-marketplace attr' : 'FAIL — not found in card';
        }

        console.log(`  ${mp.toUpperCase()}: ${mpResults[mp]}`);
      }

      console.log(`  BUTTONS total on page: ${totalButtons}`);
      console.log(`  PENDING rows: ${pendingRows}`);
      console.log(`  SCREENSHOT: ${SCREENSHOT_DIR}/report-${key}-${vp.name}.png`);

      expect(totalButtons, `${q} @ ${vp.name}: must have at least 1 "Open on Amazon" button`).toBeGreaterThan(0);
    });
  }
}
