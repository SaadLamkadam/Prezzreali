import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getWorkerLifecycleConfig } from './workerLifecycle.js';

describe('worker lifecycle config', () => {
  it('keeps local/dev workers off unless explicitly enabled', () => {
    const cfg = getWorkerLifecycleConfig({ NODE_ENV: 'development' });
    assert.equal(cfg.refreshWorkerEnabled, false);
    assert.equal(cfg.catalogCrawlerEnabled, false);
    assert.equal(cfg.priceAlertsEnabled, false);
    assert.equal(cfg.searchRefreshEnabled, false);
    assert.equal(cfg.sitemapWatcherEnabled, false);
  });

  it('starts refresh worker only when REFRESH_WORKER_ENABLED=true', () => {
    const cfg = getWorkerLifecycleConfig({ REFRESH_WORKER_ENABLED: 'true' });
    assert.equal(cfg.refreshWorkerEnabled, true);
  });

  it('starts sitemap watcher only when SITEMAP_WATCHER_ENABLED=true', () => {
    const cfg = getWorkerLifecycleConfig({ SITEMAP_WATCHER_ENABLED: 'true' });
    assert.equal(cfg.sitemapWatcherEnabled, true);
  });

  it('sitemap watcher stays off when env var is set to a non-truthy string', () => {
    for (const v of ['false', '1', 'yes', '']) {
      const cfg = getWorkerLifecycleConfig({ SITEMAP_WATCHER_ENABLED: v });
      assert.equal(
        cfg.sitemapWatcherEnabled,
        false,
        `expected false for SITEMAP_WATCHER_ENABLED=${JSON.stringify(v)}`
      );
    }
  });

  it('keeps consensus worker off by default; enabled when CONSENSUS_WORKER_ENABLED=true', () => {
    assert.equal(getWorkerLifecycleConfig({}).consensusWorkerEnabled, false);
    assert.equal(
      getWorkerLifecycleConfig({ CONSENSUS_WORKER_ENABLED: 'true' }).consensusWorkerEnabled,
      true
    );
    for (const v of ['false', '1', 'yes', '']) {
      assert.equal(
        getWorkerLifecycleConfig({ CONSENSUS_WORKER_ENABLED: v }).consensusWorkerEnabled,
        false,
        `expected false for CONSENSUS_WORKER_ENABLED=${JSON.stringify(v)}`
      );
    }
  });

  it('starts catalog crawler and price alerts only when explicitly enabled', () => {
    const cfg = getWorkerLifecycleConfig({
      CATALOG_CRAWLER_ENABLED: 'true',
      PRICE_ALERTS_ENABLED: 'true',
    });
    assert.equal(cfg.catalogCrawlerEnabled, true);
    assert.equal(cfg.priceAlertsEnabled, true);
  });

  it('supports SCRAPER_ENABLED=false as the canonical scraper disable flag', () => {
    const cfg = getWorkerLifecycleConfig({ SCRAPER_ENABLED: 'false' });
    assert.equal(cfg.scraperEnabled, false);
  });

  it('preserves ENABLE_SCRAPER=false as the existing scraper disable equivalent', () => {
    const cfg = getWorkerLifecycleConfig({ ENABLE_SCRAPER: 'false' });
    assert.equal(cfg.scraperEnabled, false);
  });

  it('lets SCRAPER_ENABLED override the legacy ENABLE_SCRAPER value', () => {
    const cfg = getWorkerLifecycleConfig({
      SCRAPER_ENABLED: 'true',
      ENABLE_SCRAPER: 'false',
    });
    assert.equal(cfg.scraperEnabled, true);
  });

  it('treats cron as effectively disabled when no cron worker flags are on', () => {
    const cfg = getWorkerLifecycleConfig({});
    assert.equal(cfg.cronDisabled, false);
    assert.equal(cfg.cronEffectivelyDisabled, true);
  });

  it('treats cron as effectively disabled when scraper egress is off, even if catalog crawler flag is on', () => {
    const cfg = getWorkerLifecycleConfig({
      CATALOG_CRAWLER_ENABLED: 'true',
      SCRAPER_ENABLED: 'false',
    });
    assert.equal(cfg.cronEffectivelyDisabled, true);
  });

  it('treats cron as effectively enabled when scraper + catalog crawler are on', () => {
    const cfg = getWorkerLifecycleConfig({
      SCRAPER_ENABLED: 'true',
      CATALOG_CRAWLER_ENABLED: 'true',
    });
    assert.equal(cfg.cronEffectivelyDisabled, false);
  });

  it('treats cron as effectively enabled when scraper + price alerts are on', () => {
    const cfg = getWorkerLifecycleConfig({
      SCRAPER_ENABLED: 'true',
      PRICE_ALERTS_ENABLED: 'true',
    });
    assert.equal(cfg.cronEffectivelyDisabled, false);
  });

  it('disables background dispatch by default (v1 contract)', () => {
    const cfg = getWorkerLifecycleConfig({});
    assert.equal(cfg.backgroundDispatchEnabled, false);
  });

  it('keeps background dispatch off when only scraper flag is on without catalog crawler', () => {
    const cfg = getWorkerLifecycleConfig({ SCRAPER_ENABLED: 'true' });
    assert.equal(cfg.backgroundDispatchEnabled, false);
  });

  it('keeps background dispatch off when catalog crawler is on but scraper egress is off', () => {
    const cfg = getWorkerLifecycleConfig({
      CATALOG_CRAWLER_ENABLED: 'true',
      SCRAPER_ENABLED: 'false',
    });
    assert.equal(cfg.backgroundDispatchEnabled, false);
  });

  it('enables background dispatch only when both SCRAPER_ENABLED and CATALOG_CRAWLER_ENABLED are true', () => {
    const cfg = getWorkerLifecycleConfig({
      SCRAPER_ENABLED: 'true',
      CATALOG_CRAWLER_ENABLED: 'true',
    });
    assert.equal(cfg.backgroundDispatchEnabled, true);
  });

  it('defaults discoveryWorkerConcurrency to 2 when env var absent', () => {
    const cfg = getWorkerLifecycleConfig({});
    assert.equal(cfg.discoveryWorkerConcurrency, 2);
  });

  it('reads DISCOVERY_WORKER_CONCURRENCY from env', () => {
    const cfg = getWorkerLifecycleConfig({ DISCOVERY_WORKER_CONCURRENCY: '4' });
    assert.equal(cfg.discoveryWorkerConcurrency, 4);
  });

  it('clamps DISCOVERY_WORKER_CONCURRENCY to minimum 1', () => {
    const cfg = getWorkerLifecycleConfig({ DISCOVERY_WORKER_CONCURRENCY: '0' });
    assert.equal(cfg.discoveryWorkerConcurrency, 1);
  });
});

