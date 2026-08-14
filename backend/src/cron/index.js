/**
 * Cron schedules. node-cron syntax: m h dom mon dow
 *
 * Worker draining runs continuously from server.js.
 * Warm lane: every 30min, enqueue refresh for products viewed recently.
 * Cold lane: nightly repair of products that haven't been refreshed.
 */

import cron from 'node-cron';
import { getDatabase } from '../db/connection.js';
import { enqueue, PRIORITY } from '../services/refreshQueue.js';
import { TIER_FRESH_MS } from '../services/freshnessPolicy.js';
import { updateProductTiers } from '../services/productMetrics.js';
import { deriveAndUpsert } from '../scripts/deriveHotQueries.js';
import { flushPendingMetrics } from '../services/cacheMetrics.js';
import { flushPendingWorkerMetrics } from '../services/workerMetrics.js';
import { runDailyAggregator, shouldAlertOnInferredFree } from '../services/dataQuality.js';
import {
  findFiringAlerts,
  formatAlertEmail,
  issueUnsubscribeToken,
  sendAlertEmail,
} from '../services/alerts.js';
import { buildCatalog, enqueueStaleProducts, buildCatalogFromSearchMisses } from '../workers/catalogCrawler.js';
import { runCatalogBootstrap } from '../scripts/catalog-bootstrap.js';
import { enqueuePendingHydration } from '../routes/scraper.js';
import { enqueueDailyDeliveryRefresh } from './dailyDeliveryRefresh.js';
import { runReverificationSweep } from './reverificationSweep.js';
import { runCronHealthCheck } from './cronHealthCheck.js';
import { runCanaryCheck } from '../services/canaryCheck.js';
import { getRollingWindow, computeZScore } from '../services/priceHistory.js';
import { runCatalogDriftSweep } from '../services/catalogDriftDetector.js';
import { runSitemapIngest } from '../scripts/sitemap-ingest.js';
import { logger } from '../utils/logger.js';

let scheduled = false;

/**
 * Write a success record to cron_runs so cronHealthCheck can verify
 * each scheduled job is actually running. Failures are non-fatal —
 * a missed write is far less harmful than crashing the cron itself.
 */
async function writeCronRunSuccess(name, meta = {}) {
  try {
    await getDatabase().collection('cron_runs').insertOne({
      name,
      status: 'success',
      finishedAt: new Date(),
      ...meta,
    });
  } catch (e) {
    logger.error({ err: e.message, name }, 'cron_runs write failed (non-fatal)');
  }
}

export function startCron({ catalogCrawlerEnabled = false, priceAlertsEnabled = false } = {}) {
  if (scheduled) return;
  scheduled = true;

  // Every 10 minutes: update product tiers and enqueue stale products based on dynamic tiers
  cron.schedule('*/10 * * * *', async () => {
    try {
      const db = getDatabase();
      await updateProductTiers(db).catch(err => logger.warn({ err: err.message }, 'Tier update failed'));

      const cutoff = new Date(Date.now() - TIER_FRESH_MS.COLD);
      const stale = await db
        .collection('marketplace_offers')
        .find({ fetchedAt: { $lt: cutoff } })
        .project({ asin: 1, marketplace: 1 })
        .limit(200)
        .toArray();

      for (const offer of stale) {
        await enqueue({
          type: 'offer',
          asin: offer.asin,
          marketplace: offer.marketplace,
          priority: PRIORITY.NORMAL,
        });
      }
      if (stale.length > 0) {
        logger.info({ enqueued: stale.length }, 'Cron: enqueued stale offer refreshes');
      }

      // marketplace_offers is currently unpopulated for most rows, so the
      // sweep above misses the canonical price data in `products.prices`.
      // Run enqueueStaleProducts unconditionally so any stale or never-
      // hydrated price row also gets queued. Idempotent — refreshQueue
      // upserts and won't duplicate pending jobs.
      const sweptProducts = await enqueueStaleProducts();
      if (sweptProducts > 0) {
        logger.info({ swept: sweptProducts }, 'Cron: hot-lane also swept stale product rows');
      }
    } catch (e) {
      logger.error(e, 'Hot-lane cron failed');
    }
  });

  // Hourly stale sweep — staggered by marketplace to prevent concurrent
  // bursts across all 4 Amazon domains at once (which trips bot-detection
  // and cascades circuit breakers). Each marketplace gets its own 15-min
  // slot: DE at :00, ES at :15, FR at :30, IT at :45.
  // Disable in dev with SKIP_CATALOG_CRON=true.
  if (catalogCrawlerEnabled && process.env.SKIP_CATALOG_CRON !== 'true') {
    for (const [minute, marketplace] of [['0', 'DE'], ['15', 'ES'], ['30', 'FR'], ['45', 'IT']]) {
      cron.schedule(`${minute} * * * *`, async () => {
        try {
          const enqueued = await enqueueStaleProducts({ onlyMarketplace: marketplace });
          if (enqueued > 0) {
            logger.debug({ marketplace, enqueued }, 'Cron: stale products enqueued');
          }
          await writeCronRunSuccess(`stale-products-${marketplace}`, { enqueued });
        } catch (e) {
          logger.error(e, `Stale-products cron failed (${marketplace})`);
        }
      });
    }
  }

  // Daily 03:30 UTC: discover new products from category/bestseller pages.
  // Crawls seed URLs in parallel (max 2 concurrently per marketplace),
  // discovers ~200-400 ASINs per run, staggered to avoid WAF blocks.
  // Disable in dev with SKIP_CATALOG_CRON=true.
  if (catalogCrawlerEnabled && process.env.SKIP_CATALOG_CRON !== 'true') {
    cron.schedule('30 3 * * *', async () => {
      try {
        const result = await buildCatalog();
        logger.info(result, 'Cron: catalog discovery complete');
        await writeCronRunSuccess('catalog-discovery', result);
      } catch (e) {
        logger.error(e, 'Catalog-discovery cron failed');
      }
    });

    // Daily 03:45 UTC: insert products stubs for any CATALOG_SEED_ASINS not
    // yet in the catalog. Decoupled from buildCatalog so the curated ASIN
    // list materialises into hydration jobs even when the Amazon search-URL
    // crawl misses them. Cron is the only auto-invocation surface — public
    // routes and server.js startup are explicitly forbidden from invoking
    // runCatalogBootstrap (audited by catalog-bootstrap.test.js).
    cron.schedule('45 3 * * *', async () => {
      try {
        const result = await runCatalogBootstrap({ db: getDatabase() });
        logger.info(result, 'Cron: catalog-asin-bootstrap complete');
        await writeCronRunSuccess('catalog-asin-bootstrap', {
          newlyInserted: result.newlyInserted,
          existingProducts: result.existingProducts,
          queuedForHydration: result.queuedForHydration,
        });
      } catch (e) {
        logger.error(e, 'Catalog-asin-bootstrap cron failed');
      }
    });
  }

  // Weekly Sunday 01:00 UTC: bulk ASIN discovery via Amazon XML sitemaps.
  // Fetches up to SITEMAP_MAX_FILES (default 15) sitemap files per marketplace,
  // inserts new product stubs (idempotent $setOnInsert), and enqueues
  // up to SITEMAP_HYDRATION_CAP LOW-priority hydration jobs.
  // Rate-limited by design — hydration drains gradually through the week.
  if (catalogCrawlerEnabled && process.env.SKIP_CATALOG_CRON !== 'true') {
    cron.schedule('0 1 * * 0', async () => {
      try {
        const result = await runSitemapIngest();
        logger.info(result.totals, 'Cron: sitemap ingest complete');
        await writeCronRunSuccess('sitemap-ingest', {
          inserted: result.totals.inserted,
          enqueued: result.totals.enqueued,
          sitemapFiles: result.totals.sitemapFiles,
        });
      } catch (e) {
        logger.error(e, 'Sitemap-ingest cron failed');
      }
    });
  }

  // Daily 05:00 UTC: discover products from trending user search misses.
  // Reads queries that returned zero results, scrapes them, and enqueues
  // discovered ASINs. Closes the feedback loop: user demand → catalog growth.
  // Disable in dev with SKIP_CATALOG_CRON=true.
  if (catalogCrawlerEnabled && process.env.SKIP_CATALOG_CRON !== 'true') {
    cron.schedule('0 5 * * *', async () => {
      try {
        const result = await buildCatalogFromSearchMisses({ topN: 25 });
        logger.info(result, 'Cron: search-miss catalog discovery complete');
        await writeCronRunSuccess('search-miss-catalog', result);
      } catch (e) {
        logger.error(e, 'Search-miss catalog cron failed');
      }
    });
  }

  // Daily 04:15 UTC: scan products for any (asin, marketplace) pair with
  // needsHydration:true or lastChecked:null and enqueue a hydrate job.
  // Read-only enqueue — does NOT call buildCatalog. Respects worker
  // lifecycle by emitting via the same refresh queue user actions use.
  // Disable in dev with SKIP_AUTO_ENQUEUE_PENDING=true.
  if (process.env.SKIP_AUTO_ENQUEUE_PENDING !== 'true') {
    cron.schedule('15 4 * * *', async () => {
      const label = 'auto-enqueue-pending';
      try {
        const db = getDatabase();
        const result = await enqueuePendingHydration({ db, enqueue, limit: 500 });
        logger.info({ cron: label, ...result }, 'Cron: auto-enqueue-pending complete');
        await writeCronRunSuccess(label, result);
      } catch (e) {
        logger.error({ cron: label, err: e.message }, 'auto-enqueue-pending cron failed');
      }
    });
  }

  // Daily 04:00 UTC: full delivery refresh for every purchasable
  // (asin, marketplace) pair — runs 30min after the catalog crawl so
  // newly-discovered ASINs are included same night. LOW priority so
  // user-triggered hydrates always preempt. Disable in dev with
  // SKIP_DAILY_DELIVERY_REFRESH=true.
  // Note: dailyDeliveryRefresh.js writes its own cron_runs row.
  if (catalogCrawlerEnabled && process.env.SKIP_DAILY_DELIVERY_REFRESH !== 'true') {
    cron.schedule('0 4 * * *', async () => {
      try {
        const result = await enqueueDailyDeliveryRefresh();
        logger.info(result, 'Cron: daily delivery refresh complete');
      } catch (e) {
        logger.error(e, 'Daily delivery refresh cron failed');
      }
    });
  }

  // Hourly: reverification sweep. Re-hydrates rows flagged needsReverification
  // by the Phase 1 sanity guards (implausible delivery, implausible base
  // price, session_suspect requeue) at HIGH priority. Capped per cycle so a
  // migration backfill does not flood the queue. Disable in dev with
  // SKIP_REVERIFICATION_SWEEP=true. Writes its own cron_runs row.
  if (process.env.SKIP_REVERIFICATION_SWEEP !== 'true') {
    cron.schedule('0 * * * *', async () => {
      try {
        const result = await runReverificationSweep();
        logger.info(result, 'Cron: reverification sweep complete');
      } catch (e) {
        logger.error(e, 'Reverification sweep cron failed');
      }
    });
  }

  // Daily 06:30 UTC: cron health check. Reads cron_runs and emits a WARN
  // line for any cron that hasn't completed in its tolerated window.
  // Disable in dev with SKIP_CRON_HEALTH_CHECK=true.
  if (process.env.SKIP_CRON_HEALTH_CHECK !== 'true') {
    cron.schedule('30 6 * * *', async () => {
      try {
        await runCronHealthCheck();
      } catch (e) {
        logger.error(e, 'Cron health check failed');
      }
    });
  }

  // Daily 06:00 UTC: catalog drift sweep — suspend ASINs that are consistently
  // unavailable across all marketplaces. Keeps the refresh queue free of
  // permanently-dead products. Disable in dev with SKIP_CATALOG_DRIFT_SWEEP=true.
  if (process.env.SKIP_CATALOG_DRIFT_SWEEP !== 'true') {
    cron.schedule('0 6 * * *', async () => {
      try {
        const result = await runCatalogDriftSweep(getDatabase());
        logger.info(result, 'Cron: catalog drift sweep complete');
        await writeCronRunSuccess('catalog-drift-sweep', result);
      } catch (e) {
        logger.error(e, 'Catalog drift sweep cron failed');
      }
    });
  }

  // Nightly: re-quote everything purchasable so all featured cards refresh by dawn
  if (catalogCrawlerEnabled) {
    cron.schedule('0 3 * * *', async () => {
    try {
      const db = getDatabase();
      const products = await db
        .collection('products')
        .find({ featured: true })
        .project({ asin: 1, prices: 1 })
        .toArray();

      for (const product of products) {
        for (const price of product.prices || []) {
          await enqueue({
            type: 'quote',
            asin: product.asin,
            marketplace: price.marketplace,
            priority: PRIORITY.LOW,
          });
        }
      }
      logger.info({ products: products.length }, 'Cron: nightly featured re-quote enqueued');
      await writeCronRunSuccess('featured-requote', { products: products.length });
    } catch (e) {
      logger.error(e, 'Nightly cron failed');
    }
    });
  }

  // Weekly: re-derive hot_queries from the last 30 days of analytics + the
  // manual seed list. Runs Sunday 04:00 (after the nightly re-quote and
  // before Monday morning traffic). Cheap — pure DB read + small upserts.
  // Disable in dev with SKIP_HOT_QUERIES_CRON=true.
  if (process.env.SKIP_HOT_QUERIES_CRON !== 'true') {
    cron.schedule('0 4 * * 0', async () => {
      try {
        const stats = await deriveAndUpsert({ windowDays: 30, topN: 200 });
        logger.info(stats, 'Cron: weekly hot-queries derivation complete');
        await writeCronRunSuccess('hot-queries', stats);
      } catch (e) {
        logger.error(e, 'Hot-queries cron failed');
      }
    });
  }

  // Every 5 minutes: flush in-process telemetry counters into the per-hour
  // bucket on cache_metrics_hourly. Persistent rollups survive restarts and
  // back the /api/admin/telemetry/cache/history endpoint.
  // Disable in dev with SKIP_METRICS_FLUSH=true.
  if (process.env.SKIP_METRICS_FLUSH !== 'true') {
    cron.schedule('*/5 * * * *', async () => {
      try {
        const db = getDatabase();
        await flushPendingMetrics({ db, logger });
      } catch (e) {
        logger.warn({ err: e.message }, 'Metrics flush cron failed');
      }
    });

    // Worker telemetry flush — same cadence, separate try/catch so a
    // cache_metrics failure can't suppress worker_metrics writes (and
    // vice-versa).
    cron.schedule('*/5 * * * *', async () => {
      try {
        const db = getDatabase();
        await flushPendingWorkerMetrics({ db, logger });
      } catch (e) {
        logger.warn({ err: e.message }, 'Worker metrics flush cron failed');
      }
    });
  }

  // Daily 02:30 UTC: catalog-sweep — for catalog rows that have a
  // pending placeholder for any tracked marketplace, enqueue a single
  // hydration job. Replaces the per-search re-hydration that used to
  // run on every catalog branch hit (S11.2). Bounded — only enqueues
  // Continuous Hydration Feeder — every 15 minutes: checks if the refresh_jobs
  // queue is running low (< 3,000 pending) and feeds the next batch of unhydrated
  // products so the refresh worker never starves and hydrates the 191k catalog continuously.
  cron.schedule('*/15 * * * *', async () => {
    try {
      const db = getDatabase();
      const pendingCount = await db.collection('refresh_jobs').countDocuments({
        status: { $in: ['pending', 'in_progress'] },
      });

      if (pendingCount < 3000) {
        const batchLimit = 5000;
        const candidates = await db.collection('products')
          .find({
            $or: [
              { 'prices.basePrice': null },
              { 'prices.needsHydration': true },
            ],
          })
          .project({ asin: 1, prices: 1 })
          .limit(batchLimit)
          .toArray();

        let enqueued = 0;
        for (const product of candidates) {
          for (const m of ['DE', 'IT', 'FR', 'ES']) {
            const p = (product.prices || []).find((row) => row.marketplace === m);
            if (!p || p.basePrice === null || p.needsHydration === true) {
              enqueue({
                type: 'hydrate',
                asin: product.asin,
                marketplace: m,
                priority: PRIORITY.LOW,
                reason: 'continuous_feeder',
              }).catch(() => {});
              enqueued += 1;
            }
          }
        }

        if (enqueued > 0) {
          logger.info({ pendingCount, enqueued }, 'Cron: continuous hydration feeder replenished queue');
          await writeCronRunSuccess('continuous-hydration-feeder', { enqueued, pendingCount });
        }
      }
    } catch (err) {
      logger.error({ err: err?.message }, 'Continuous hydration feeder cron failed');
    }
  });

  // Daily 01:00 UTC: roll up yesterday's clickthrough_observations into
  // data_quality_daily and check the inferred-free-shipping FP rate.
  // Backs the trust loop and the SWOT's biggest threat-to-manage.
  // Disable in dev with SKIP_DATA_QUALITY_CRON=true.
  if (process.env.SKIP_DATA_QUALITY_CRON !== 'true') {
    cron.schedule('0 1 * * *', async () => {
      try {
        const summary = await runDailyAggregator();
        logger.info(
          {
            day: summary.day,
            total: summary.total,
            inferredFree: summary.inferredFree,
            inferredFreeRate: summary.inferredFreeRate,
          },
          'Cron: daily data-quality summary written'
        );
        await writeCronRunSuccess('data-quality', {
          day: summary.day,
          total: summary.total,
          inferredFreeRate: summary.inferredFreeRate,
        });
        if (shouldAlertOnInferredFree(summary)) {
          logger.warn(
            {
              day: summary.day,
              total: summary.total,
              inferredFree: summary.inferredFree,
              inferredFreeRate: summary.inferredFreeRate,
            },
            'ALERT: inferred-free-shipping FP rate exceeded threshold — tighten extractMaltaShipping fallback'
          );
          if (process.env.ALERT_EMAIL_ENABLED === 'true') {
            const to = process.env.ALERT_OPS_EMAIL;
            if (to) {
              sendAlertEmail({
                to,
                subject: `[MPC] Data quality alert: inferredFreeRate=${summary.inferredFreeRate?.toFixed(3)}`,
                body: `Day: ${summary.day}\nTotal observations: ${summary.total}\nInferred free: ${summary.inferredFree}\nRate: ${summary.inferredFreeRate?.toFixed(3)}\n\nThe inferred-free-shipping false-positive rate exceeded the alert threshold. Review extractMaltaShipping fallback logic.`,
              }).catch((err) => {
                logger.warn({ err: err.message }, 'data-quality: alert email send failed (non-fatal)');
              });
            }
          }
        }
      } catch (e) {
        logger.error(e, 'Daily data-quality cron failed');
      }
    });
  }

  // Daily 06:00 UTC: price-watch alert sweep. Iterates pending alerts,
  // looks up the current cheapest delivered total from search_cache +
  // products, fires email when threshold is met (or for back-in-stock
  // alerts when an offer first appears). Marks fired alerts notified=true.
  // Disable in dev with SKIP_ALERTS_CRON=true.
  if (priceAlertsEnabled && process.env.SKIP_ALERTS_CRON !== 'true') {
    cron.schedule('0 6 * * *', async () => {
      try {
        const db = getDatabase();
        const fires = await findFiringAlerts(db);
        const frontendUrl = process.env.FRONTEND_URL || 'https://prezzreali.com';
        let sent = 0;
        for (const { alert, currentCheapest } of fires) {
          const unsubscribeToken = issueUnsubscribeToken({
            alertId: alert._id.toString(),
            email: alert.email,
          });
          const unsubscribeUrl = `${frontendUrl.replace(/\/$/, '')}/api/alerts/unsubscribe?token=${unsubscribeToken}`;
          const { subject, body } = formatAlertEmail({
            alert,
            currentCheapest,
            unsubscribeUrl,
            frontendUrl,
          });
          const result = await sendAlertEmail({ to: alert.email, subject, body });
          if (result.ok) {
            await db.collection('product_alerts').updateOne(
              { _id: alert._id },
              { $set: { notified: true, notifiedAt: new Date() } }
            );
            sent += 1;
          }
        }
        logger.info({ candidates: fires.length, sent }, 'Cron: alerts sweep complete');
        await writeCronRunSuccess('alerts-sweep', { candidates: fires.length, sent });
      } catch (e) {
        logger.error(e, 'Alerts cron failed');
      }
    });
  }

  if (!catalogCrawlerEnabled) {
    logger.info('Catalog crawler disabled by CATALOG_CRAWLER_ENABLED=false');
  }
  if (!priceAlertsEnabled) {
    logger.info('Price alerts disabled by PRICE_ALERTS_ENABLED=false');
  }

  // Every 6h staggered: canary ASIN check per marketplace.
  // Fetches one known-stable ASIN per marketplace through the normal
  // hydrator, asserts basePrice is non-null. A null result on a non-blocked
  // marketplace means Amazon DOM changed — circuit breaker won't catch it
  // because the page returns HTTP 200 with garbled data.
  // Disable in dev with SKIP_CANARY_CHECK=true.
  if (process.env.SKIP_CANARY_CHECK !== 'true') {
    for (const [minute, marketplace] of [['0', 'DE'], ['10', 'ES'], ['20', 'FR'], ['30', 'IT']]) {
      cron.schedule(`${minute} */6 * * *`, async () => {
        try {
          await runCanaryCheck(marketplace);
        } catch (e) {
          logger.error(e, `Canary check failed (${marketplace})`);
        }
      });
    }
  }

  // Every 4h: price-drift detection — finds products whose basePrice varies
  // anomalously across marketplaces and enqueues a re-scrape. Cheap because
  // it runs entirely in MongoDB; no outbound traffic. Catches stale rows
  // and parser misses that wouldn't trip a single-marketplace check.
  // Disable in dev with SKIP_PRICE_DRIFT_CRON=true.
  if (process.env.SKIP_PRICE_DRIFT_CRON !== 'true') {
    cron.schedule('0 */4 * * *', async () => {
      try {
        const result = await runPriceDriftDetection({ db: getDatabase(), enqueue });
        logger.info(result, 'Cron: price-drift detection complete');
        await writeCronRunSuccess('price-drift-detection', result);
      } catch (e) {
        logger.error(e, 'Price-drift detection cron failed');
      }
    });
  }

  // Weekly Sunday 02:00 UTC: refresh category tree seeds from Amazon's department
  // sidebar. Runs before the 03:30 buildCatalog so new subcategory URLs are
  // available for that day's catalog crawl. Requires CATALOG_CRAWLER_ENABLED=true.
  if (catalogCrawlerEnabled && process.env.SKIP_CATALOG_CRON !== 'true') {
    cron.schedule('0 2 * * 0', async () => {
      try {
        const { refreshCategorySeeds } = await import('../services/categoryTreeCrawler.js');
        const result = await refreshCategorySeeds();
        logger.info(result, 'Cron: category tree refresh complete');
        await writeCronRunSuccess('category-tree-refresh', result);
      } catch (e) {
        logger.error(e, 'Category tree refresh cron failed');
      }
    });
  }

  // Refresh base prices via PA API every 4 hours — keeps catalog fresh
  // between hydration cycles without WAF risk.
  if (process.env.AMAZON_PAAPI_ACCESS_KEY) {
    cron.schedule('0 */4 * * *', async () => {
      logger.info('PA API price refresh cron starting');
      try {
        const { hydrateBasePricesViaPaApi } = await import('../services/paApiClient.js');
        const db = getDatabase();
        const cutoff = new Date(Date.now() - 6 * 3600 * 1000);
        const stale = await db.collection('products').find({
          prices: { $elemMatch: { marketplace: { $in: ['DE', 'IT', 'FR', 'ES'] }, needsHydration: false, $or: [{ lastChecked: { $lt: cutoff } }, { basePrice: null }] } },
        }).project({ asin: 1 }).limit(1000).toArray();
        const asins = [...new Set(stale.map((p) => p.asin))];
        const mps = ['DE', 'IT', 'FR', 'ES'];
        for (let i = 0; i < asins.length; i += 10) {
          const batch = asins.slice(i, i + 10);
          for (const mp of mps) {
            const prices = await hydrateBasePricesViaPaApi(batch, mp).catch(() => ({}));
            for (const [asin, data] of Object.entries(prices)) {
              await db.collection('products').updateOne(
                { asin, 'prices.marketplace': mp },
                { $set: { 'prices.$.basePrice': data.basePrice, 'prices.$.basePriceSource': 'pa-api', 'prices.$.lastChecked': new Date() } }
              ).catch(() => {});
            }
            await new Promise((r) => setTimeout(r, 1100));
          }
        }
        logger.info({ count: asins.length }, 'PA API price refresh cron complete');
        await writeCronRunSuccess('pa-api-price-refresh', { count: asins.length });
      } catch (err) {
        logger.error({ err: err?.message }, 'PA API price refresh cron failed');
      }
    });
  }

  logger.info('✓ Cron schedules registered');
}

/**
 * Find products whose basePrice varies suspiciously across marketplaces and
 * enqueue a HIGH-priority hydrate for every row of those products.
 *
 * Coefficient of variation (CV) = stddev / mean. CV > threshold means the
 * spread is too wide to be normal cross-EU price variance and is likely a
 * parser miss or a stale row.
 *
 * Default threshold 0.35 — chosen so a single-marketplace price difference
 * of >35% relative to the median triggers re-verification. Configurable via
 * PRICE_DRIFT_CV_THRESHOLD env var so it can be tuned without redeploy.
 *
 * Considers only rows refreshed within the last 48h to avoid permanently
 * flagging long-abandoned ASINs.
 *
 * Returns `{ scanned, flagged, enqueued }` so the cron_runs record carries
 * an audit trail.
 */
export async function runPriceDriftDetection({
  db,
  enqueue: enqueueJob,
  cvThreshold = Number(process.env.PRICE_DRIFT_CV_THRESHOLD) || 0.35,
  lookbackMs = 48 * 60 * 60_000,
} = {}) {
  if (!db || typeof enqueueJob !== 'function') {
    throw new Error('runPriceDriftDetection: db and enqueue are required');
  }
  const cutoff = new Date(Date.now() - lookbackMs);
  const candidates = await db
    .collection('products')
    .find({ 'prices.basePrice': { $ne: null } })
    .project({ asin: 1, prices: 1 })
    .toArray();

  let flagged = 0;
  let enqueued = 0;
  for (const product of candidates) {
    const recent = (product.prices || []).filter(
      (p) =>
        typeof p.basePrice === 'number' &&
        p.basePrice > 0 &&
        p.lastChecked &&
        new Date(p.lastChecked) > cutoff,
    );
    if (recent.length < 2) continue;
    const values = recent.map((p) => p.basePrice);
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    if (mean <= 0) continue;
    const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
    const cv = Math.sqrt(variance) / mean;
    if (cv <= cvThreshold) continue;
    flagged += 1;
    // Augment each flagged row with a Z-score from its 30-day rolling window.
    // Additive — CV detection still drives the enqueue decision; Z-score is
    // recorded in cron_runs metadata for monitoring and future deal scoring.
    for (const price of recent) {
      let zScoreMeta = null;
      try {
        const window = await getRollingWindow(db, product.asin, price.marketplace, 30);
        const zResult = computeZScore(price.basePrice, window);
        if (zResult !== null) {
          zScoreMeta = { zScore: zResult.zScore, mean: zResult.mean, sampleSize: zResult.sampleSize };
        }
      } catch (err) {
        // Non-fatal — Z-score enrichment must not block the enqueue.
        logger.warn(
          { asin: product.asin, marketplace: price.marketplace, err: err?.message },
          'price-drift: Z-score lookup failed (non-fatal)'
        );
      }
      await enqueueJob({
        type: 'hydrate',
        asin: product.asin,
        marketplace: price.marketplace,
        priority: PRIORITY.HIGH,
        reason: `price_drift_cv_${cv.toFixed(2)}`,
        ...(zScoreMeta !== null && { zScore: zScoreMeta.zScore }),
      });
      enqueued += 1;
    }
  }
  return { scanned: candidates.length, flagged, enqueued };
}
