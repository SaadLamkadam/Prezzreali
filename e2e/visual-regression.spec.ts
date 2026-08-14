import { test, expect, type Page, type Route } from '@playwright/test';

/**
 * Visual regression suite.
 *
 * Pins the layout of high-traffic surfaces at 320/768/1024/1440. We mock
 * dynamic API endpoints with deterministic fixtures so a real layout
 * regression — broken card grid, hero collapsing, header overlap — is
 * the only thing that fails. We do NOT snapshot live data.
 *
 * First run locally:
 *   npx playwright test e2e/visual-regression.spec.ts --update-snapshots
 *
 * Subsequent runs:
 *   npx playwright test e2e/visual-regression.spec.ts
 */

const VIEWPORTS = [
  { name: '320', width: 320, height: 800 },
  { name: '768', width: 768, height: 1100 },
  { name: '1024', width: 1024, height: 1200 },
  { name: '1440', width: 1440, height: 1400 },
] as const;

const PAGES = [
  { name: 'home', path: '/' },
  { name: 'how-it-works', path: '/how-it-works' },
  { name: 'compare-iphone15', path: '/compare?q=iphone%2015' },
] as const;

// Deterministic fixtures — no Date.now(), no random IDs.
const FIXED_NOW = '2026-05-07T08:00:00.000Z';

const STATS_FIXTURE = {
  asinCount: 1247,
  cachedQueriesCount: 318,
  maltaDeliverableOfferCount: 4203,
  lastRefresh: FIXED_NOW,
  lastRefreshAgeSeconds: 60,
  generatedAt: FIXED_NOW,
  cached: false,
};

const SEARCH_FIXTURE = {
  mode: 'scraped-cached',
  query: 'iphone 15',
  cachedAt: FIXED_NOW,
  cacheAgeSeconds: 600,
  scrapedMarketplaces: ['DE', 'IT', 'FR', 'ES'],
  failedMarketplaces: [],
  blockedMarketplaces: [],
  pagination: {
    hasMore: false,
    hydratedCount: 3,
    totalMarketplaceSlots: 12,
    pendingCount: 0,
    totalCandidates: 3,
  },
  products: [
    {
      asin: 'B0CHX2F5QR',
      title: 'Apple iPhone 15 (128 GB) — Black',
      slug: 'apple-iphone-15-128-gb-black',
      imageUrl: 'https://m.media-amazon.com/images/I/61bK6PMOC3L._AC_SL1500_.jpg',
      brand: 'Apple',
      prices: [
        {
          marketplace: 'DE',
          basePrice: 799,
          shippingPrice: 12.5,
          totalPrice: 811.5,
          currency: 'EUR',
          availabilityStatus: 'available',
          shippingVerified: true,
          verificationTier: 'confirmed',
          fetchedAt: FIXED_NOW,
          needsHydration: false,
        },
        {
          marketplace: 'IT',
          basePrice: 819,
          shippingPrice: 9.99,
          totalPrice: 828.99,
          currency: 'EUR',
          availabilityStatus: 'available',
          shippingVerified: true,
          verificationTier: 'confirmed',
          fetchedAt: FIXED_NOW,
          needsHydration: false,
        },
      ],
    },
    {
      asin: 'B0CHX1W1XY',
      title: 'Apple iPhone 15 Plus (256 GB) — Blue',
      slug: 'apple-iphone-15-plus-256-gb-blue',
      imageUrl: 'https://m.media-amazon.com/images/I/61eTNOg9zUL._AC_SL1500_.jpg',
      brand: 'Apple',
      prices: [
        {
          marketplace: 'FR',
          basePrice: 1019,
          shippingPrice: 14.0,
          totalPrice: 1033.0,
          currency: 'EUR',
          availabilityStatus: 'available',
          shippingVerified: true,
          verificationTier: 'confirmed',
          fetchedAt: FIXED_NOW,
          needsHydration: false,
        },
      ],
    },
    {
      asin: 'B0CHX5GP1L',
      title: 'Apple iPhone 15 Pro (256 GB) — Natural Titanium',
      slug: 'apple-iphone-15-pro-256-gb-natural-titanium',
      imageUrl: 'https://m.media-amazon.com/images/I/81SigpJN1KL._AC_SL1500_.jpg',
      brand: 'Apple',
      prices: [
        {
          marketplace: 'ES',
          basePrice: 1199,
          shippingPrice: 11.5,
          totalPrice: 1210.5,
          currency: 'EUR',
          availabilityStatus: 'available',
          shippingVerified: true,
          verificationTier: 'confirmed',
          fetchedAt: FIXED_NOW,
          needsHydration: false,
        },
      ],
    },
  ],
};

async function mockApi(page: Page) {
  await page.route('**/api/stats', (route: Route) =>
    route.fulfill({ contentType: 'application/json', body: JSON.stringify(STATS_FIXTURE) })
  );
  await page.route('**/api/search**', (route: Route) =>
    route.fulfill({ contentType: 'application/json', body: JSON.stringify(SEARCH_FIXTURE) })
  );
  // Anything else under /api/ that we haven't explicitly mocked — make
  // sure it doesn't 500-bomb the page. Return an empty success.
  await page.route('**/api/**', (route: Route) => {
    if (route.request().resourceType() === 'fetch') {
      return route.fulfill({ contentType: 'application/json', body: '{}' });
    }
    return route.continue();
  });
}

async function disableMotion(page: Page) {
  await page.addStyleTag({
    content: `
      *, *::before, *::after {
        animation-duration: 0s !important;
        animation-delay: 0s !important;
        transition-duration: 0s !important;
        transition-delay: 0s !important;
        scroll-behavior: auto !important;
      }
    `,
  });
}

async function settle(page: Page) {
  await page.evaluate(() => document.fonts?.ready);
  await page.waitForLoadState('networkidle').catch(() => {});
}

test.describe('visual regression', () => {
  for (const vp of VIEWPORTS) {
    for (const p of PAGES) {
      test(`${p.name} @ ${vp.name}`, async ({ page }) => {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await mockApi(page);
        await page.goto(p.path);
        await disableMotion(page);
        await settle(page);

        // Mask any remaining live freshness/age text. Best-effort selectors.
        const dynamicMasks = [
          page.locator('[data-testid="freshness"]'),
          page.locator('time'),
        ];

        await expect(page).toHaveScreenshot(
          `${p.name}-${vp.name}.png`,
          {
            fullPage: true,
            animations: 'disabled',
            mask: dynamicMasks,
            maxDiffPixelRatio: 0.01,
          }
        );
      });
    }
  }
});
