import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright config for the v1 golden-path E2E suite.
 *
 * Three tests, deliberately. We keep the suite small because:
 *   - Unit tests already cover business logic (helpers, filters, scoring).
 *   - The truth-invariant suite already pins UI claim-protection rules.
 *   - E2E's only job here is to catch the integration-shaped bugs the
 *     other layers can't see (router, page transitions, real DOM).
 *
 * Running:
 *   npm run e2e              — full suite (chromium, headless)
 *   npm run e2e:headed       — see the browser drive
 *   npm run e2e:ui           — Playwright UI mode (interactive)
 *
 * Prerequisite: backend must already be running on :5001 with Mongo.
 * The frontend dev server is started automatically by `webServer` below.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI ? 'list' : [['list'], ['html', { open: 'never' }]],

  use: {
    baseURL: 'http://localhost:3001',
    trace: 'on-first-retry',
    // We don't need video unless a test fails — keeps the run fast.
    video: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },

  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],

  // Auto-start the Vite dev server. Reuses an existing :3001 process so
  // a developer can keep `npm run dev` running in another terminal and
  // iterate on the test without paying the cold-start tax.
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:3001',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
