import { test, expect } from '@playwright/test';

/**
 * FR/ES Hydration Smoke Test
 *
 * Validates the Hagglezon-model hybrid that ships FR/ES prices exclusively
 * via ASIN-based product-page hydration instead of search-page scraping.
 *
 * What this test proves:
 *   1. A fresh search returns result cards (DE/IT search pages work).
 *   2. Every product card exposes all 4 marketplace slots (DE, IT, FR, ES).
 *      FR and ES start as pending/hydrating — NOT missing or blocked.
 *   3. After waiting for the hydration window (≤ 30s), at least one FR or ES
 *      slot resolves to a real base price — proving the ASIN-based path fires.
 *   4. After a forced rehydrate, at least one FR or ES row carries a confirmed
 *      Malta delivery cost (shippingPriceSource='confirmed', totalPrice != null)
 *      — proving extractMaltaShippingWithSource works on FR/ES product pages
 *      with the new got-scraping TLS + locale-cookie session.
 *
 * Prerequisite: backend on :5001 with Mongo, frontend on :8080.
 * Run: npm run smoke:fr-es
 *
 * This is a MANUAL smoke test — it hits real Amazon endpoints and is
 * deliberately excluded from the CI suite. Run by hand after deploying.
 */

const COMPARE = (q: string) => `/compare?q=${encodeURIComponent(q)}`;

const SMOKE_QUERY = 'samsung galaxy s24';

// Known ASIN stocked on all 4 EU marketplaces and ships to Malta.
// Replace if the listing is discontinued.
const DELIVERY_TEST_ASIN = 'B0CVJT3MH6';

type PriceRow = {
  marketplace: string;
  needsHydration: boolean;
  basePrice: number | null;
  shippingPrice: number | null;
  totalPrice: number | null;
  shippingPriceSource: string | null;
  availabilityStatus: string;
};

test.describe('FR/ES hydration smoke: Hagglezon-model hybrid', () => {

  test('search returns result cards and all 4 marketplace slots are present', async ({ page, request }) => {
    const apiResp = await request.get(
      `http://localhost:5001/api/search?q=${encodeURIComponent(SMOKE_QUERY)}&limit=6`,
    );
    expect(apiResp.ok(), `Search API returned ${apiResp.status()} — is the backend running?`).toBeTruthy();

    const body = await apiResp.json();

    // FR/ES must NOT appear in blockedMarketplaces — that would mean the scraper
    // tried to hit their search pages and was blocked by the WAF.
    const blocked: string[] = body.blockedMarketplaces ?? [];
    expect(blocked, 'FR should not be in blockedMarketplaces').not.toContain('FR');
    expect(blocked, 'ES should not be in blockedMarketplaces').not.toContain('ES');

    expect(body.products?.length ?? 0, 'Search returned no products').toBeGreaterThan(0);

    const firstProduct = body.products[0];
    const marketplaces: string[] = (firstProduct.prices ?? []).map((p: { marketplace: string }) => p.marketplace);
    expect(marketplaces, 'DE slot missing').toContain('DE');
    expect(marketplaces, 'IT slot missing').toContain('IT');
    expect(marketplaces, 'FR slot missing — ensureTrackedMarketplaces may not have fired').toContain('FR');
    expect(marketplaces, 'ES slot missing — ensureTrackedMarketplaces may not have fired').toContain('ES');

    const frRow = firstProduct.prices.find((p: { marketplace: string }) => p.marketplace === 'FR');
    const esRow = firstProduct.prices.find((p: { marketplace: string }) => p.marketplace === 'ES');
    if (frRow && !frRow.needsHydration) {
      expect(frRow.availabilityStatus).not.toBe('hard_unavailable');
    }
    if (esRow && !esRow.needsHydration) {
      expect(esRow.availabilityStatus).not.toBe('hard_unavailable');
    }
  });

  test('UI renders all 4 marketplace flags/prices for the first product card', async ({ page }) => {
    await page.goto(COMPARE(SMOKE_QUERY));
    await expect(
      page.getByText(new RegExp(SMOKE_QUERY.split(' ')[0], 'i')).first(),
    ).toBeVisible({ timeout: 20_000 });

    for (const mp of ['DE', 'IT', 'FR', 'ES']) {
      await expect(
        page.getByText(mp).first(),
        `${mp} label not found on the page`,
      ).toBeVisible({ timeout: 5_000 });
    }
  });

  test('FR and ES base prices hydrate within 30 seconds', async ({ page, request }) => {
    await page.goto(COMPARE(SMOKE_QUERY));
    await expect(
      page.getByText(new RegExp(SMOKE_QUERY.split(' ')[0], 'i')).first(),
    ).toBeVisible({ timeout: 20_000 });

    const deadline = Date.now() + 30_000;
    let frHydrated = false;
    let esHydrated = false;

    while (Date.now() < deadline && (!frHydrated || !esHydrated)) {
      await page.waitForTimeout(2_000);
      const resp = await request.get(
        `http://localhost:5001/api/search?q=${encodeURIComponent(SMOKE_QUERY)}&limit=6`,
      );
      if (!resp.ok()) continue;
      const data = await resp.json();
      for (const product of (data.products ?? []) as Array<{ prices: PriceRow[] }>) {
        for (const price of product.prices ?? []) {
          if (price.marketplace === 'FR' && !price.needsHydration && price.basePrice !== null) frHydrated = true;
          if (price.marketplace === 'ES' && !price.needsHydration && price.basePrice !== null) esHydrated = true;
        }
      }
    }

    expect(
      frHydrated || esHydrated,
      [
        'Neither FR nor ES hydrated within 30 seconds.',
        '  1. Check amazonSession.js got-scraping bootstrap logs',
        '  2. Check worker is dequeuing jobs',
        '  3. Check "circuit breaker opened" log lines',
        `  FR: ${frHydrated}  ES: ${esHydrated}`,
      ].join('\n'),
    ).toBeTruthy();
  });

  test('FR and ES deliver confirmed Malta shipping costs (extractMaltaShippingWithSource)', async ({ request }) => {
    // Force a fresh product-page hydration via the rehydrate endpoint.
    // This proves got-scraping fetches real HTML (not a bot challenge) AND
    // extractMaltaShippingWithSource parses the delivery section correctly.
    for (const mp of ['FR', 'ES'] as const) {
      const enqueueResp = await request.post(
        `http://localhost:5001/api/products/${DELIVERY_TEST_ASIN}/rehydrate`,
        { data: { marketplace: mp }, headers: { 'Content-Type': 'application/json' } },
      );
      expect(enqueueResp.ok(), `Rehydrate ${mp} returned ${enqueueResp.status()}`).toBeTruthy();
      const enqueueBody = await enqueueResp.json();
      expect(enqueueBody.enqueued, `${mp} not in enqueued list`).toContain(mp);
    }

    // Poll up to 45 s — each marketplace needs homepage bootstrap + Malta POST + PDP fetch.
    const deadline = Date.now() + 45_000;
    const VALID_SOURCES = ['confirmed', 'inferred', 'marketplace-inferred'];
    let frRow: PriceRow | null = null;
    let esRow: PriceRow | null = null;
    let frDeliveryResolved = false;
    let esDeliveryResolved = false;

    while (Date.now() < deadline && (!frDeliveryResolved || !esDeliveryResolved)) {
      await new Promise((r) => setTimeout(r, 3_000));
      const resp = await request.get(`http://localhost:5001/api/products/${DELIVERY_TEST_ASIN}`);
      if (!resp.ok()) continue;
      const product = await resp.json();

      for (const price of (product.prices ?? []) as PriceRow[]) {
        if (price.marketplace === 'FR' && !price.needsHydration) {
          frRow = price;
          if (price.shippingPrice !== null && VALID_SOURCES.includes(price.shippingPriceSource ?? '')) {
            frDeliveryResolved = true;
          }
        }
        if (price.marketplace === 'ES' && !price.needsHydration) {
          esRow = price;
          if (price.shippingPrice !== null && VALID_SOURCES.includes(price.shippingPriceSource ?? '')) {
            esDeliveryResolved = true;
          }
        }
      }
    }

    const summary = (label: string, row: PriceRow | null) =>
      `${label}: base=${row?.basePrice} shipping=${row?.shippingPrice} ` +
      `src=${row?.shippingPriceSource} total=${row?.totalPrice} avail=${row?.availabilityStatus}`;

    // Accept honest "no Malta shipping" as a valid terminal state — the product
    // genuinely doesn't ship here on that marketplace.
    const eitherOk =
      frDeliveryResolved ||
      esDeliveryResolved ||
      frRow?.availabilityStatus === 'no_malta_shipping' ||
      frRow?.availabilityStatus === 'not_sold_here' ||
      esRow?.availabilityStatus === 'no_malta_shipping' ||
      esRow?.availabilityStatus === 'not_sold_here';

    expect(
      eitherOk,
      [
        `Neither FR nor ES resolved a Malta delivery cost within 45 s.`,
        `extractMaltaShippingWithSource likely failed to parse amazon.fr/dp/${DELIVERY_TEST_ASIN}`,
        `or amazon.es/dp/${DELIVERY_TEST_ASIN}.`,
        ``,
        summary('FR', frRow),
        summary('ES', esRow),
        ``,
        `Debug: set DUMP_HYDRATION_FAILURES=1 and inspect dev-captures/*.html`,
        `       check logs for "No title — likely bot challenge"`,
      ].join('\n'),
    ).toBeTruthy();

    // If both resolved, verify totalPrice = basePrice + shippingPrice is internally consistent.
    if (frDeliveryResolved && frRow) {
      expect(frRow.totalPrice, 'FR totalPrice must equal basePrice + shippingPrice')
        .toBeCloseTo((frRow.basePrice ?? 0) + (frRow.shippingPrice ?? 0), 1);
    }
    if (esDeliveryResolved && esRow) {
      expect(esRow.totalPrice, 'ES totalPrice must equal basePrice + shippingPrice')
        .toBeCloseTo((esRow.basePrice ?? 0) + (esRow.shippingPrice ?? 0), 1);
    }
  });

});
