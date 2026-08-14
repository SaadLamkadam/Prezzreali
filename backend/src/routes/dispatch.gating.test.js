/**
 * Regression net for PR-A — public route dispatch gating.
 *
 * Two layers of proof:
 *
 *   1. Contract: getWorkerLifecycleConfig() returns the expected gates
 *      for the env combinations the routes branch on. If this drifts,
 *      the route gates silently flip.
 *   2. Source-presence: the actual gate strings live where they need to
 *      live in the route source. This is intentionally a textual check —
 *      we are not stubbing the express stack to assert "did you call
 *      searchAllMarketplaces?" because the precedent in this repo is
 *      pure unit tests, and a textual guard catches removal of the
 *      gate regardless of how the call is wrapped.
 *
 * Together they prevent the leaks described in
 * docs/PUBLIC_ROUTE_DISPATCH_AUDIT.md (P1-A, P1-B, P1-C, P2) from
 * silently coming back.
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { getWorkerLifecycleConfig } from '../config/workerLifecycle.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SEARCH_JS = readFileSync(join(__dirname, 'search.js'), 'utf8');
const QUOTES_JS = readFileSync(join(__dirname, 'quotes.js'), 'utf8');

describe('public-route dispatch gating — lifecycle contract', () => {
  // Snapshot env so individual tests can mutate freely without
  // bleeding into the rest of the suite.
  const originalEnv = { ...process.env };
  beforeEach(() => {
    delete process.env.SCRAPER_ENABLED;
    delete process.env.ENABLE_SCRAPER;
    delete process.env.REFRESH_WORKER_ENABLED;
    delete process.env.CATALOG_CRAWLER_ENABLED;
  });
  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('SCRAPER_ENABLED=false closes the scraper gate the routes read', () => {
    const lifecycle = getWorkerLifecycleConfig({ SCRAPER_ENABLED: 'false' });
    assert.equal(lifecycle.scraperEnabled, false,
      'route guards predicate live scrape on lifecycle.scraperEnabled');
  });

  it('REFRESH_WORKER_ENABLED=false closes the hydration gate the routes read', () => {
    const lifecycle = getWorkerLifecycleConfig({
      SCRAPER_ENABLED: 'true',
      REFRESH_WORKER_ENABLED: 'false',
    });
    assert.equal(lifecycle.refreshWorkerEnabled, false);
  });

  it('both flags true opens both gates', () => {
    const lifecycle = getWorkerLifecycleConfig({
      SCRAPER_ENABLED: 'true',
      REFRESH_WORKER_ENABLED: 'true',
    });
    assert.equal(lifecycle.scraperEnabled, true);
    assert.equal(lifecycle.refreshWorkerEnabled, true);
  });

  it('default env (no flags) keeps scraper enabled but workers off', () => {
    const lifecycle = getWorkerLifecycleConfig({});
    assert.equal(lifecycle.scraperEnabled, true,
      'legacy default — scraper allowed unless SCRAPER_ENABLED=false');
    assert.equal(lifecycle.refreshWorkerEnabled, false,
      'workers must be opt-in via REFRESH_WORKER_ENABLED=true');
  });
});

describe('public-route dispatch gating — search.js source guard', () => {
  it('imports getWorkerLifecycleConfig', () => {
    assert.match(SEARCH_JS, /from '\.\.\/config\/workerLifecycle\.js'/,
      'search.js must import the lifecycle config to make a gating decision');
  });

  it('gates the cache-miss live scrape on lifecycle.scraperEnabled', () => {
    // P1-A: the searchAllMarketplaces call at the cache-miss path must
    // be inside an if (lifecycle.scraperEnabled) branch (or otherwise
    // short-circuited when the gate is closed). The simplest textual
    // proof: the file contains both the gate read and the negative
    // branch sets the X-Scraper-Disabled header.
    assert.match(SEARCH_JS, /if \(!lifecycle\.scraperEnabled\)[\s\S]*?X-Scraper-Disabled/,
      'P1-A regression: cache-miss path must set X-Scraper-Disabled when gate is closed');
  });

  it('gates the /expand lazy live scrape on lifecycle.scraperEnabled', () => {
    // P1-B: both lazy-scrape branches in /expand are AND-ed with
    // lifecycle.scraperEnabled. This pattern catches both call sites.
    const matches = SEARCH_JS.match(/lifecycle\.scraperEnabled/g) || [];
    assert.ok(matches.length >= 3,
      `P1-B regression: expected lifecycle.scraperEnabled to gate at least 3 sites in search.js, found ${matches.length}`);
  });

  it('gates enqueuePendingHydration on refreshWorkerEnabled && scraperEnabled at every public-handler call site', () => {
    // P2: every enqueuePendingHydration call inside a public route
    // sits behind the worker gate, mirroring the products.js:390
    // precedent. The function definition and the
    // refreshSearchCacheFor() worker call are not handler dispatch
    // sites and are intentionally excluded.
    const PUBLIC_HANDLER_CONTEXTS = [
      'cached-demand-swr',
      'catalog-demand-swr',
      'live-demand-swr',
      'expand',
      'expand-catalog',
    ];
    for (const context of PUBLIC_HANDLER_CONTEXTS) {
      assert.match(
        SEARCH_JS,
        new RegExp(`enqueuePendingHydration\\([\\s\\S]{0,180}'${context}'`),
        `P2 regression: missing demand-refresh dispatch context '${context}'`
      );
    }
    assert.match(
      SEARCH_JS,
      /if \(cachedLifecycle\.refreshWorkerEnabled && cachedLifecycle\.scraperEnabled\)/,
      'cached SWR admission must be lifecycle-gated'
    );
    assert.match(
      SEARCH_JS,
      /if \(catalogLifecycle\.scraperEnabled && catalogLifecycle\.refreshWorkerEnabled\)/,
      'catalog SWR admission must be lifecycle-gated'
    );
    // Live/expand negative branches surface the disabled state to the UI.
    const hydrationDisabledHeaders = SEARCH_JS.match(/X-Hydration-Disabled/g) || [];
    assert.ok(hydrationDisabledHeaders.length >= 3,
      `expected disabled headers for live/expand handlers, found ${hydrationDisabledHeaders.length}`);
  });
});

describe('public-route dispatch gating — quotes.js source guard', () => {
  it('imports getWorkerLifecycleConfig', () => {
    assert.match(QUOTES_JS, /from '\.\.\/config\/workerLifecycle\.js'/,
      'quotes.js must import the lifecycle config to make a gating decision');
  });

  it('gates the per-marketplace enqueue loop on refreshWorkerEnabled && scraperEnabled', () => {
    // P1-C: the for-loop that enqueues quote/offer jobs must be
    // wrapped by the worker availability check. The negative branch
    // must surface X-Hydration-Disabled so the UI never advertises a
    // refresh that no worker will ever consume.
    assert.match(QUOTES_JS, /lifecycle\.refreshWorkerEnabled && lifecycle\.scraperEnabled/,
      'P1-C regression: quotes.js must AND-gate enqueue on refreshWorkerEnabled && scraperEnabled');
    assert.match(QUOTES_JS, /X-Hydration-Disabled/,
      'P1-C regression: quotes.js must surface X-Hydration-Disabled when the gate is closed');
  });

  it('reports refreshing: [] when hydration is disabled', () => {
    // Truth contract: a UI that sees `refreshing: ['DE','IT',...]`
    // expects a worker to drain those jobs. With the gate closed
    // there is no consumer, so the route must report no refresh.
    assert.match(QUOTES_JS, /refreshing: hydrationEnabled\s*\?[\s\S]*?:\s*\[\]/,
      'quotes.js must return refreshing: [] when hydrationEnabled is false');
  });
});
