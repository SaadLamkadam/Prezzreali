function readBoolean(env, name) {
  if (env[name] === undefined) return null;
  return String(env[name]).toLowerCase() === 'true';
}

function readScraperEnabled(env) {
  const canonical = readBoolean(env, 'SCRAPER_ENABLED');
  if (canonical !== null) return canonical;
  if (env.ENABLE_SCRAPER !== undefined) {
    return String(env.ENABLE_SCRAPER).toLowerCase() !== 'false';
  }
  return true;
}

export function getWorkerLifecycleConfig(env = process.env) {
  const scraperEnabled = readScraperEnabled(env);
  const refreshWorkerEnabled = readBoolean(env, 'REFRESH_WORKER_ENABLED') === true;
  const catalogCrawlerEnabled = readBoolean(env, 'CATALOG_CRAWLER_ENABLED') === true;
  const priceAlertsEnabled = readBoolean(env, 'PRICE_ALERTS_ENABLED') === true;
  const searchRefreshEnabled = readBoolean(env, 'SEARCH_REFRESH_WORKER_ENABLED') === true;
  const sitemapWatcherEnabled = readBoolean(env, 'SITEMAP_WATCHER_ENABLED') === true;
  const consensusWorkerEnabled = readBoolean(env, 'CONSENSUS_WORKER_ENABLED') === true;
  const cronDisabled = env.SKIP_CRON === 'true';
  // Per-marketplace concurrency cap for catalog discovery jobs. Separate from
  // the refresh worker's hydration concurrency. Defaults to 2.
  const discoveryWorkerConcurrency = Math.max(1, parseInt(env.DISCOVERY_WORKER_CONCURRENCY || '2', 10));

  // Effective cron state: server.js only registers cron when scraper egress
  // is on AND at least one cron-driven worker (catalog crawler or price
  // alerts) is enabled. Surface that truth so /health reflects what is
  // actually scheduled — not just whether SKIP_CRON was set.
  const cronEffectivelyDisabled =
    cronDisabled ||
    !scraperEnabled ||
    !(catalogCrawlerEnabled || priceAlertsEnabled);

  // Single source-of-truth for any background-dispatch path reachable from
  // a public route (e.g. homepage deal discovery, opportunistic catalog
  // refresh). When this is false, public routes must serve cached/DB data
  // and must never call into Amazon scrapers. Circuit breakers are not a
  // substitute for a disabled dispatch gate.
  const backgroundDispatchEnabled = scraperEnabled && catalogCrawlerEnabled;

  return {
    scraperEnabled,
    refreshWorkerEnabled,
    catalogCrawlerEnabled,
    priceAlertsEnabled,
    searchRefreshEnabled,
    sitemapWatcherEnabled,
    consensusWorkerEnabled,
    cronDisabled,
    cronEffectivelyDisabled,
    backgroundDispatchEnabled,
    discoveryWorkerConcurrency,
  };
}

