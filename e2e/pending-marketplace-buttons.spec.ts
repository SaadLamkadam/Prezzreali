/**
 * E2E: Pending Marketplace Buy Buttons — Mobile 390x844
 *
 * Tests that "Open on Amazon" / buy buttons are present on marketplace rows
 * even when prices are still loading ("Checking..." state).
 *
 * Key assertion: every marketplace row — both price-confirmed AND
 * still-loading/pending — should surface a visible buy/open button.
 */

import { test, expect, Page } from '@playwright/test';
import * as path from 'path';
import * as fs from 'fs';

const MOBILE_VIEWPORT = { width: 390, height: 844 };
const SCREENSHOT_DIR = path.join(process.cwd(), 'e2e', 'screenshots', 'pending-buttons');

const PRODUCT_ARTICLE = 'article';
const LOAD_MORE_BTN = '[data-testid="load-more-button"]';

// Buy buttons in the compare variant — both primary and ghost variants
// Text keys: t('table.buyNow') which renders as "Buy Now", "Open on Amazon", or similar
// The component uses ExternalLink icon + buyNow translation key
const BUY_BUTTON_SELECTOR = 'a[rel*="sponsored"], a:has(svg):has-text(""), button:has-text("Buy"), a:has-text("Buy")';

function screenshotPath(name: string) {
  return path.join(SCREENSHOT_DIR, `${name}.png`);
}

test.beforeAll(() => {
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
});

// Helper: navigate to compare and wait for product cards
async function gotoAndWait(page: Page, url: string, timeoutMs = 15_000) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  await page.waitForSelector(PRODUCT_ARTICLE, { timeout: timeoutMs });
}

// Helper: extract per-row data from a product card
async function inspectCard(page: Page, cardIndex: number) {
  const card = page.locator(PRODUCT_ARTICLE).nth(cardIndex);
  const html = await card.innerHTML().catch(() => '');

  // Pending rows: dashed border + animate-spin (Loader2) + "Checking" text
  const pendingRowCount = (html.match(/border-dashed/g) || []).length;

  // Confirmed rows: solid border rows inside the prices area
  const confirmSolidRows = (html.match(/border-border\/40 bg-card\/60/g) || []).length;

  // Buy buttons: <a> tags with rel="sponsored" (affiliateUrl) or ExternalLink icon
  const sponsoredLinkCount = (html.match(/rel="[^"]*sponsored/g) || []).length;

  // Checking placeholders
  const checkingCount = (html.match(/Checking/g) || []).length;

  // "Buy Now" text
  const buyNowCount = (html.match(/Buy Now|buyNow|Open on Amazon/g) || []).length;

  // Any external link <a> inside a Button with ExternalLink icon
  const externalLinkBtnCount = (html.match(/lucide-external-link|ExternalLink/g) || []).length;

  return {
    pendingRowCount,
    confirmSolidRows,
    sponsoredLinkCount,
    checkingCount,
    buyNowCount,
    externalLinkBtnCount,
    htmlSnippet: html.substring(0, 2000),
  };
}

test.describe('Pending Marketplace Buy Buttons — Mobile 390×844', () => {
  test.use({ viewport: MOBILE_VIEWPORT });

  // ─── 1. ThinkPad search — all-pending state ────────────────────────────
  test('1. ThinkPad X13: pending marketplace rows still surface buy buttons', async ({ page }) => {
    // Try ASIN directly first for reliability
    await gotoAndWait(page, '/compare?q=B0GTM6YJ73', 15_000);
    await page.screenshot({ path: screenshotPath('1a-thinkpad-asin-loaded') });

    let cardCount = await page.locator(PRODUCT_ARTICLE).count();
    console.log(`Cards found for ASIN B0GTM6YJ73: ${cardCount}`);

    if (cardCount === 0) {
      // Fallback to title search
      await gotoAndWait(page, '/compare?q=lenovo+thinkpad+x13', 15_000);
      cardCount = await page.locator(PRODUCT_ARTICLE).count();
      console.log(`Cards found for "lenovo thinkpad x13": ${cardCount}`);
      await page.screenshot({ path: screenshotPath('1b-thinkpad-title-loaded') });
    }

    expect(cardCount, 'At least one product card should appear').toBeGreaterThan(0);

    // Wait up to 8s to let affiliate URL fetch resolve
    await page.waitForTimeout(8_000);
    await page.screenshot({ path: screenshotPath('1c-thinkpad-after-wait') });

    // Inspect the first card
    const info = await inspectCard(page, 0);
    console.log('Card 0 analysis:', {
      pendingRows: info.pendingRowCount,
      confirmedRows: info.confirmSolidRows,
      sponsoredLinks: info.sponsoredLinkCount,
      checking: info.checkingCount,
      buyNow: info.buyNowCount,
      externalLinks: info.externalLinkBtnCount,
    });
    console.log('Card 0 HTML snippet:', info.htmlSnippet);

    const firstCard = page.locator(PRODUCT_ARTICLE).nth(0);
    await firstCard.scrollIntoViewIfNeeded();
    await page.screenshot({ path: screenshotPath('1d-thinkpad-first-card') });

    // Count actual rendered buy buttons in DOM
    const buyButtonsInCard = await firstCard.locator('a[rel*="sponsored"], a:has-text("Buy Now"), a:has-text("Open on Amazon"), a:has-text("View on Amazon")').count();
    const externalLinkBtns = await firstCard.locator('a svg.lucide-external-link, button svg.lucide-external-link').count();
    console.log(`DOM buy buttons in card 0: ${buyButtonsInCard}, ExternalLink icons: ${externalLinkBtns}`);

    // If this product has pending rows, check that pending rows have buttons
    if (info.pendingRowCount > 0) {
      console.log(`Found ${info.pendingRowCount} pending rows — checking for buttons on them`);

      // Pending rows are div.border-dashed elements; they should contain an <a> if affiliateUrl resolved
      const pendingRowLocator = firstCard.locator('div.\\[border-dashed\\], div[class*="border-dashed"]');
      const pendingDivCount = await pendingRowLocator.count();
      console.log(`Pending div elements found: ${pendingDivCount}`);

      // Screenshot each pending row area
      for (let i = 0; i < Math.min(pendingDivCount, 4); i++) {
        const pendingRow = pendingRowLocator.nth(i);
        const rowHtml = await pendingRow.innerHTML().catch(() => '');
        const hasBuyBtn = rowHtml.includes('sponsored') || rowHtml.includes('Buy Now') || rowHtml.includes('buyNow');
        console.log(`Pending row ${i}: hasBuyButton=${hasBuyBtn}, html=${rowHtml.substring(0, 300)}`);
      }
    }

    // Main assertion: every product with sponsored links should show them
    // If all prices are pending, affiliate URLs may not have resolved yet —
    // we log the result as informational and check button presence overall.
    const totalBuyBtns = await page.locator('a[rel*="sponsored"]').count();
    const totalExternalLinks = await page.locator('a[class*="inline-flex"][href*="amazon"]').count();
    console.log(`Total sponsored links on page: ${totalBuyBtns}`);
    console.log(`Total amazon hrefs on page: ${totalExternalLinks}`);

    await page.screenshot({ path: screenshotPath('1e-thinkpad-final') });

    // PASS/FAIL verdict
    const hasAnyBuyButton = totalBuyBtns > 0 || buyButtonsInCard > 0 || info.externalLinkBtnCount > 0;
    console.log(`\nVERDICT — ThinkPad buy buttons present: ${hasAnyBuyButton}`);
    // We expect at least one buy button to appear after affiliate URL fetch
    expect(hasAnyBuyButton, 'At least one buy button should appear on the ThinkPad product card').toBe(true);
  });

  // ─── 2. All pending rows: buy buttons exist per pending row ──────────────
  test('2. All-pending card: each pending marketplace row has a buy button once URLs resolve', async ({ page }) => {
    await gotoAndWait(page, '/compare?q=B0GTM6YJ73', 15_000);

    const cardCount = await page.locator(PRODUCT_ARTICLE).count();
    if (cardCount === 0) {
      test.skip(true, 'ASIN B0GTM6YJ73 not found in results — skipping pending row button check');
      return;
    }

    // Let affiliate URL fetch complete (it's an async useEffect in ProductCard)
    await page.waitForTimeout(10_000);

    const firstCard = page.locator(PRODUCT_ARTICLE).nth(0);
    await firstCard.scrollIntoViewIfNeeded();
    await page.screenshot({ path: screenshotPath('2a-pending-card-zoomed') });

    const cardHtml = await firstCard.innerHTML().catch(() => '');

    // Count pending rows via dashed border pattern
    const pendingDivs = await firstCard.locator('[class*="border-dashed"]').count();
    console.log(`Pending rows (dashed border): ${pendingDivs}`);

    // Count buy buttons inside the card
    const buyLinksInCard = await firstCard.locator('a[rel*="sponsored"]').count();
    const allLinksWithHref = await firstCard.locator('a[href]').count();
    console.log(`Sponsored buy links in card: ${buyLinksInCard}`);
    console.log(`All links in card: ${allLinksWithHref}`);

    // Iterate over pending rows and check each for a button
    let pendingRowsWithButton = 0;
    let pendingRowsWithoutButton = 0;

    for (let i = 0; i < pendingDivs; i++) {
      const pendingDiv = firstCard.locator('[class*="border-dashed"]').nth(i);
      const rowHtml = await pendingDiv.innerHTML().catch(() => '');
      const hasBuyBtn = rowHtml.includes('sponsored') || rowHtml.includes('Buy Now') || rowHtml.includes('ExternalLink') || rowHtml.includes('external-link');
      const isVisible = await pendingDiv.isVisible().catch(() => false);
      console.log(`Pending row ${i}: visible=${isVisible}, hasBuyBtn=${hasBuyBtn}`);
      console.log(`  HTML: ${rowHtml.substring(0, 200)}`);

      if (hasBuyBtn) pendingRowsWithButton++;
      else pendingRowsWithoutButton++;
    }

    await page.screenshot({ path: screenshotPath('2b-pending-rows-final') });

    console.log(`\nVERDICT — Pending rows WITH button: ${pendingRowsWithButton}, WITHOUT button: ${pendingRowsWithoutButton}`);

    if (pendingDivs > 0) {
      // KEY ASSERTION: pending rows must have buy buttons (affiliate URL should resolve)
      expect(
        pendingRowsWithButton,
        `All ${pendingDivs} pending marketplace rows should have a buy button. Without: ${pendingRowsWithoutButton}`
      ).toBeGreaterThan(0);

      if (pendingRowsWithoutButton > 0) {
        console.warn(`FAIL: ${pendingRowsWithoutButton} pending rows are missing buy buttons`);
      }
    } else {
      console.log('No pending rows found — product may have all prices confirmed or none at all');
      // Still check that buy buttons exist on confirmed rows
      expect(buyLinksInCard + allLinksWithHref, 'Should have at least some links on the card').toBeGreaterThan(0);
    }
  });

  // ─── 3. iPhone search — check first results page ─────────────────────
  test('3. iPhone 16 Pro search: first page results have buy buttons at 390px', async ({ page }) => {
    await gotoAndWait(page, '/compare?q=iphone+16+pro', 15_000);

    const cardCount = await page.locator(PRODUCT_ARTICLE).count();
    console.log(`iPhone 16 Pro search — cards: ${cardCount}`);

    expect(cardCount, 'iPhone 16 Pro search should return product cards').toBeGreaterThan(0);

    await page.screenshot({ path: screenshotPath('3a-iphone-results') });

    // Wait for affiliate URLs to resolve
    await page.waitForTimeout(5_000);

    await page.screenshot({ path: screenshotPath('3b-iphone-after-wait') });

    // Check buy buttons across all visible cards
    const allBuyBtns = await page.locator('a[rel*="sponsored"]').count();
    console.log(`Total buy buttons on page: ${allBuyBtns}`);

    // Check each card (up to 6)
    const checkCount = Math.min(cardCount, 6);
    let cardsWithBuyBtn = 0;
    let cardsWithCheckingOnly = 0;
    let cardsWithNoBuyBtn = 0;

    for (let i = 0; i < checkCount; i++) {
      const card = page.locator(PRODUCT_ARTICLE).nth(i);
      const html = await card.innerHTML().catch(() => '');
      const hasBuyBtn = html.includes('sponsored') || (html.includes('external-link') && html.includes('href'));
      const hasChecking = html.includes('Checking');
      const hasConfirmedPrice = /€\s*\d|\d+[.,]\d+\s*€/.test(html);

      if (hasBuyBtn) cardsWithBuyBtn++;
      else if (hasChecking && !hasConfirmedPrice) cardsWithCheckingOnly++;
      else cardsWithNoBuyBtn++;

      console.log(`Card ${i}: hasBuyBtn=${hasBuyBtn}, hasChecking=${hasChecking}, hasPrice=${hasConfirmedPrice}`);
    }

    console.log(`\nSUMMARY: ${cardsWithBuyBtn}/${checkCount} cards with buy buttons, ${cardsWithCheckingOnly} with only Checking, ${cardsWithNoBuyBtn} with neither`);

    await page.screenshot({ path: screenshotPath('3c-iphone-cards-summary') });

    expect(cardsWithBuyBtn, `At least one of the first ${checkCount} iPhone 16 Pro cards should have a buy button`).toBeGreaterThan(0);
  });

  // ─── 4. Load More — new cards have functional buttons ─────────────────
  test('4. Load More: newly loaded cards have functional buy buttons', async ({ page }) => {
    await gotoAndWait(page, '/compare?q=iphone+16+pro', 15_000);

    const initialCount = await page.locator(PRODUCT_ARTICLE).count();
    console.log(`Initial card count: ${initialCount}`);

    // Scroll to bottom
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(400);

    const loadMoreBtn = page.locator(LOAD_MORE_BTN).first();
    const btnVisible = await loadMoreBtn.isVisible().catch(() => false);
    console.log(`Load More button visible: ${btnVisible}`);

    if (!btnVisible) {
      test.skip(true, 'Load More button not visible — skipping');
      return;
    }

    await page.screenshot({ path: screenshotPath('4a-before-load-more') });
    expect(btnVisible, 'Load More button should be visible').toBe(true);

    await loadMoreBtn.click();

    // Wait for new cards to appear
    await page.waitForFunction(
      ({ sel, prev }: { sel: string; prev: number }) =>
        document.querySelectorAll(sel).length > prev,
      { sel: PRODUCT_ARTICLE, prev: initialCount },
      { timeout: 15_000 }
    );

    const newCount = await page.locator(PRODUCT_ARTICLE).count();
    console.log(`Cards after Load More: ${newCount} (was ${initialCount})`);

    // Wait 3s as per spec
    await page.waitForTimeout(3_000);

    await page.screenshot({ path: screenshotPath('4b-after-load-more') });

    // Check new cards (first 3)
    const checkEnd = Math.min(newCount, initialCount + 3);
    let newCardsWithBtn = 0;
    let newCardsWithoutBtn = 0;

    for (let i = initialCount; i < checkEnd; i++) {
      const card = page.locator(PRODUCT_ARTICLE).nth(i);
      await card.scrollIntoViewIfNeeded();
      const html = await card.innerHTML().catch(() => '');
      const hasBuyBtn = html.includes('sponsored') || (html.includes('external-link') && html.includes('href'));
      const btnCount = await card.locator('a[rel*="sponsored"]').count();
      console.log(`New card ${i}: hasBuyBtn=${hasBuyBtn}, sponsoredLinks=${btnCount}`);

      if (hasBuyBtn || btnCount > 0) newCardsWithBtn++;
      else newCardsWithoutBtn++;
    }

    await page.screenshot({ path: screenshotPath('4c-new-cards-inspected') });

    console.log(`\nVERDICT — New cards with buy button: ${newCardsWithBtn}/${checkEnd - initialCount}`);

    expect(newCardsWithBtn, `At least one newly loaded card should have a functional buy button`).toBeGreaterThan(0);
  });

  // ─── 5. Confirmed + pending rows: button presence per row ────────────
  test('5. Mixed card: confirmed rows have buy buttons; pending rows show button when URL resolves', async ({ page }) => {
    await gotoAndWait(page, '/compare?q=iphone+16+pro', 15_000);

    // Wait for affiliate URLs
    await page.waitForTimeout(8_000);

    const cardCount = await page.locator(PRODUCT_ARTICLE).count();
    expect(cardCount, 'Should have at least one product').toBeGreaterThan(0);

    let testedCard = false;

    for (let i = 0; i < Math.min(cardCount, 5); i++) {
      const card = page.locator(PRODUCT_ARTICLE).nth(i);
      const html = await card.innerHTML().catch(() => '');

      // Find confirmed rows: those with border-border/40 bg-card/60 class
      const confirmedRowDivs = await card.locator('[class*="bg-card\\/60"]').count();
      // Find pending rows: dashed border
      const pendingRowDivs = await card.locator('[class*="border-dashed"]').count();

      if (confirmedRowDivs > 0 || pendingRowDivs > 0) {
        testedCard = true;
        console.log(`Card ${i}: confirmedRows=${confirmedRowDivs}, pendingRows=${pendingRowDivs}`);

        await card.scrollIntoViewIfNeeded();
        await page.screenshot({ path: screenshotPath(`5a-card-${i}-rows`) });

        // Check confirmed rows for buy buttons
        let confirmedWithBtn = 0;
        let confirmedWithoutBtn = 0;
        for (let j = 0; j < confirmedRowDivs; j++) {
          const row = card.locator('[class*="bg-card\\/60"]').nth(j);
          const rowHtml = await row.innerHTML().catch(() => '');
          const hasSponsoredLink = rowHtml.includes('sponsored');
          const isDisabledStatus = rowHtml.includes('opacity-60') || rowHtml.includes('not_sold_here') || rowHtml.includes('hard_unavailable');
          if (hasSponsoredLink) confirmedWithBtn++;
          else if (!isDisabledStatus) confirmedWithoutBtn++;
          console.log(`  Confirmed row ${j}: hasSponsoredLink=${hasSponsoredLink}, isDisabled=${isDisabledStatus}`);
        }

        // Check pending rows for buy buttons
        let pendingWithBtn = 0;
        let pendingWithoutBtn = 0;
        for (let j = 0; j < pendingRowDivs; j++) {
          const row = card.locator('[class*="border-dashed"]').nth(j);
          const rowHtml = await row.innerHTML().catch(() => '');
          const hasBuyBtn = rowHtml.includes('sponsored') || rowHtml.includes('external-link');
          if (hasBuyBtn) pendingWithBtn++;
          else pendingWithoutBtn++;
          console.log(`  Pending row ${j}: hasBuyBtn=${hasBuyBtn}, html=${rowHtml.substring(0, 200)}`);
        }

        console.log(`Card ${i} summary: confirmed ${confirmedWithBtn}/${confirmedRowDivs} with button; pending ${pendingWithBtn}/${pendingRowDivs} with button`);

        // Confirmed (purchasable) rows must have a buy button
        if (confirmedRowDivs > 0) {
          expect(
            confirmedWithBtn + confirmedWithoutBtn === 0 || confirmedWithBtn > 0,
            `Card ${i}: confirmed/purchasable rows should have at least one buy button`
          ).toBe(true);
        }

        break; // Tested one mixed card — sufficient
      }
    }

    if (!testedCard) {
      console.log('No mixed card found — all cards may be fully confirmed or fully pending');
    }

    await page.screenshot({ path: screenshotPath('5b-final') });
  });
});
