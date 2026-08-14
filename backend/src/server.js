/**
 * Malta Price Compare Backend Server
 *
 * Provides endpoints for:
 * 1. Analytics event collection
 * 2. Discovery engine scraping
 * 3. Product data aggregation
 * 4. Cache management
 */

import './instrument.js';
import 'dotenv/config';
import * as Sentry from '@sentry/node';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import pinoHttp from 'pino-http';
import { connectDatabase } from './db/connection.js';
import { logger } from './utils/logger.js';
import { denyListMiddleware } from './middleware/denyList.js';
import analyticsRoutes from './routes/analytics.js';
import scraperRoutes from './routes/scraper.js';
import healthRoutes from './routes/health.js';
import authRoutes from './routes/auth.js';
import affiliateRoutes from './routes/affiliate.js';
import alertsRoutes from './routes/alerts.js';
import productsRoutes from './routes/products.js';
import destinationsRoutes from './routes/destinations.js';
import quotesRoutes from './routes/quotes.js';
import sitemapRoutes from './routes/sitemap.js';
import seoLandingRoutes from './routes/seoLandingPages.js';
import searchRoutes from './routes/search.js';
import statsRoutes from './routes/stats.js';
import dataQualityPublicRoutes from './routes/dataQualityPublic.js';
import telemetryRoutes from './routes/telemetry.js';
import adminCatalogRoutes from './routes/adminCatalog.js';
import adminAlertsRoutes from './routes/adminAlerts.js';
import donateRoutes from './routes/donate.js';
import contactRoutes from './routes/contact.js';
import { startCron } from './cron/index.js';
import { runForever, stopRefreshWorker } from './workers/refreshWorker.js';
import { runSearchRefreshForever, stopSearchRefreshWorker } from './workers/searchRefreshWorker.js';
import { startMemoryWatchdog } from './utils/memoryWatchdog.js';
import { runSitemapWatcherForever, stopSitemapWatcher } from './workers/sitemapWatcher.js';
import { runConsensusWorkerForever, stopConsensusWorker } from './workers/consensusWorker.js';
import { assertMaltaEgressReady } from './config/maltaEgress.js';
import { getWorkerLifecycleConfig } from './config/workerLifecycle.js';
import { setSnapshotIndexStatus } from './state/snapshotIndexStatus.js';

const app = express();
// Railway (and most cloud providers) terminate TLS and forward the real client
// IP in X-Forwarded-For. Without this, express-rate-limit reads the proxy IP
// and all requests appear to share one IP, bypassing per-IP limits.
app.set('trust proxy', 1);
const DEV_PORT = 5001;
const PORT = process.env.PORT || DEV_PORT;
if (process.env.NODE_ENV !== 'production' && Number(PORT) !== DEV_PORT) {
  throw new Error(`Dev server must run on port ${DEV_PORT} (Vite proxy is hardwired to it). Got PORT=${PORT}.`);
}

// ============================================================================
// MIDDLEWARE
// ============================================================================

// Sensitive path deny-list — first thing in the chain so that
// /.git/config, /.env, /package.json, and friends never reach a route or
// static handler. Returns 404 (not 403) so we don't confirm existence.
app.use(denyListMiddleware);

// Security headers — strict CSP + standard hardening
app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "https://js.stripe.com"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
        imgSrc: ["'self'", "data:", "blob:", "https:"],
        connectSrc: ["'self'", "https://api.stripe.com", "https://js.stripe.com"],
        frameSrc: ["https://js.stripe.com", "https://hooks.stripe.com"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
        upgradeInsecureRequests: [],
      },
    },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  })
);

// AI / TDM opt-out — applied to every response.
// EU Copyright Directive Article 4 requires a machine-readable opt-out
// signal. X-Robots-Tag is honored by Bing/OpenAI/Microsoft; the noai/noimageai
// directives + the C2PA-compatible reservation are recognised by major crawlers.
app.use((req, res, next) => {
  res.setHeader('X-Robots-Tag', 'noai, noimageai');
  res.setHeader('TDM-Reservation', '1');
  res.setHeader('TDM-Policy', 'https://prezzreali.mt/.well-known/tdm.json');
  next();
});

// CORS configuration — strict allow-list. Production = canonical domain only.
const isProd = process.env.NODE_ENV === 'production';
const DEFAULT_ORIGINS = isProd
  ? 'https://prezzreali.mt,https://www.prezzreali.mt,https://saadsirius.github.io'
  : 'http://localhost:3000,http://localhost:3001,http://127.0.0.1:3001,http://localhost:5173,http://127.0.0.1:5173,http://localhost:8080,http://127.0.0.1:8080,https://saadsirius.github.io,https://prezzreali.mt';
const ALLOWED_ORIGINS = (process.env.CORS_ORIGINS || DEFAULT_ORIGINS)
  .split(',').map((o) => o.trim()).filter(Boolean);

app.use(
  cors({
    origin: (origin, cb) => {
      // In production, REJECT no-origin requests (curl, server-to-server) too
      // unless explicitly listed; this prevents trivial scraping.
      if (!origin) {
        if (isProd) return cb(null, false);
        return cb(null, true);
      }
      if (ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
      // Return false (block silently) instead of an Error so that OPTIONS
      // preflights from disallowed origins get a 204/no-CORS-headers response
      // rather than a 500 from the Express error handler.
      cb(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
);

// Request logging
app.use(
  pinoHttp({
    logger,
    useLevel: 'info',
  })
);

// Parsing
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));

// ── Rate limiting (defense in depth against scraping) ────────────────────
// Short windows by design: a misbehaving SPA tab shouldn't be able to
// silently consume a 15-minute budget on the first half-second of a render
// loop. Per-minute caps stop runaway clients within seconds while leaving
// healthy users with plenty of headroom.

// Tier 1: global per-minute cap — cheap flood protection.
const globalLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: Number(process.env.RATE_LIMIT_MAX || (isProd ? 120 : 600)),
  message: { error: 'Too many requests from this IP, please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.path === '/health' || req.path === '/api/health',
});
app.use(globalLimiter);

// Tier 2: stricter per-endpoint caps for data-rich routes that scrapers
// love. Tuned to comfortably absorb the hydration-polling pattern (one
// /api/search every 2s while a result is being verified) but pinch off
// runaway loops within a minute.
const dataLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: isProd ? 60 : 300,
  message: { error: 'Too many requests for this endpoint. Please slow down.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Tier 2b: 15-minute sustained cap layered on top of the per-minute cap.
// Stops a bot that paces itself just under the per-minute ceiling.
const dataLimiterBurst = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isProd ? 600 : 5000,
  message: { error: 'Sustained request rate exceeded. Please slow down.' },
  standardHeaders: true,
  legacyHeaders: false,
});

// Tier 3: very high cap for client analytics events (legitimate burst traffic)
const analyticsLimiter = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 1000,
  skip: (req) => !req.path.includes('/batch'),
});

app.use('/api/analytics', analyticsLimiter);
app.use('/api/discover', dataLimiter, dataLimiterBurst);
app.use('/api/products', dataLimiter, dataLimiterBurst);
app.use('/api/quotes', dataLimiter, dataLimiterBurst);
app.use('/api/search', dataLimiter, dataLimiterBurst);

// ============================================================================
// ROUTES
// ============================================================================

// Health check endpoint
app.use('/health', healthRoutes);
app.use('/api/health', healthRoutes);

// Analytics endpoints
app.use('/api/analytics', analyticsRoutes);

// Discovery/Scraper endpoints
app.use('/api/discover', scraperRoutes);
app.use('/api/scraper', scraperRoutes);

// Auth endpoints
app.use('/api/auth', authRoutes);

// Affiliate redirect + config management
app.use('/api/affiliate', affiliateRoutes);

// Product price alerts
app.use('/api/alerts', alertsRoutes);

// Product catalog (CRUD)
app.use('/api/products', productsRoutes);

// Malta destination profiles (admin)
app.use('/api/destinations', destinationsRoutes);

// Delivery quotes — fresh prices for Malta
app.use('/api/quotes', quotesRoutes);

// Unified search (catalog match + Amazon search fallback)
app.use('/api/search', searchRoutes);

// Public stats — catalog size, cache freshness, last refresh.
// Backs the homepage trust line that replaces the static "4 stores" claim.
app.use('/api/stats', statsRoutes);

// Public data-quality — rolling 30-day rollup of the trust-loop
// observations. Backs the /about/data-quality page. Read-only,
// rate-limited, 60s memoised. Exposes only rates, not raw observation
// counts beyond daily totals.
app.use('/api/data-quality', dataQualityPublicRoutes);

// Admin-only operator telemetry — cache hit rate, age distribution,
// worker success rate. Read-only, in-process snapshot.
app.use('/api/admin/telemetry', telemetryRoutes);
app.use('/api/admin/catalog', adminCatalogRoutes);
app.use('/api/admin/alerts', adminAlertsRoutes);

// Donations via Stripe
app.use('/api/donate', donateRoutes);

// Contact form submissions
app.use('/api/contact', contactRoutes);

// SEO endpoints (sitemap.xml, robots.txt) — served at root, not /api
app.use('/', sitemapRoutes);

// Programmatic long-tail SEO pages (S16). Mounted at root, must be
// BEFORE any catch-all SPA static handler so the regex match wins.
app.use('/', seoLandingRoutes);

// ============================================================================
// ERROR HANDLING
// ============================================================================

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    error: 'Endpoint not found',
    path: req.path,
    method: req.method,
  });
});

// Sentry error capture — must run before the user's error handler
Sentry.setupExpressErrorHandler(app);

// Global error handler
app.use((err, req, res, next) => {
  logger.error(err, 'Unhandled error');

  const statusCode = err.statusCode || 500;
  const message = err.message || 'Internal Server Error';

  res.status(statusCode).json({
    error: message,
    requestId: req.id,
    ...(process.env.NODE_ENV === 'development' && {
      stack: err.stack,
      details: err,
    }),
  });
});

// ============================================================================
// SERVER STARTUP
// ============================================================================

// Bounded Mongo connect — never blocks app.listen indefinitely.
const MONGO_CONNECT_TIMEOUT_MS = Number(process.env.MONGO_CONNECT_TIMEOUT_MS || 8000);
const MONGO_CONNECT_MAX_ATTEMPTS = Number(process.env.MONGO_CONNECT_MAX_ATTEMPTS || 4);
const MONGO_CONNECT_RETRY_DELAY_MS = Number(process.env.MONGO_CONNECT_RETRY_DELAY_MS || 2000);

async function connectDatabaseWithTimeout() {
  return Promise.race([
    connectDatabase(),
    new Promise((_, reject) =>
      setTimeout(
        () => reject(new Error(`connectDatabase timeout after ${MONGO_CONNECT_TIMEOUT_MS}ms`)),
        MONGO_CONNECT_TIMEOUT_MS,
      ),
    ),
  ]);
}

async function connectDatabaseWithRetry() {
  let lastError;
  for (let attempt = 1; attempt <= MONGO_CONNECT_MAX_ATTEMPTS; attempt++) {
    try {
      await connectDatabaseWithTimeout();
      if (attempt > 1) {
        logger.info({ attempt }, '✓ MongoDB connected after retry');
      }
      return;
    } catch (error) {
      lastError = error;
      logger.warn(
        { attempt, max: MONGO_CONNECT_MAX_ATTEMPTS, err: error?.message || String(error) },
        'MongoDB connect attempt failed',
      );
      if (attempt < MONGO_CONNECT_MAX_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, MONGO_CONNECT_RETRY_DELAY_MS));
      }
    }
  }
  throw lastError;
}

/**
 * Background infrastructure bring-up. Runs AFTER app.listen so /health
 * is reachable even if Mongo or workers hang. Each failure is logged
 * once and never crashes the API process.
 *
 * Worker lifecycle contract: every disabled worker logs exactly one
 * "disabled" message at startup. No repeated spam.
 */
async function bringUpInfrastructure() {
  const lifecycle = getWorkerLifecycleConfig();
  const egress = assertMaltaEgressReady();
  const canScrape = !egress.scraperDisabled && lifecycle.scraperEnabled;

  // Connect to MongoDB (best-effort, bounded)
  if (process.env.SKIP_DB === 'true') {
    logger.info('⊘ Skipping database connection (SKIP_DB=true)');
    setSnapshotIndexStatus({ state: 'skipped' });
  } else {
    try {
      await connectDatabaseWithRetry();
      logger.info('✓ Connected to MongoDB');
    } catch (error) {
      logger.error({ err: error?.message || String(error) }, 'MongoDB connect failed after retries — API will continue serving /health, but DB-dependent routes will 503');
      setSnapshotIndexStatus({ state: 'skipped' });
      return; // skip workers — they all need DB
    }

    // Phase 7 — ensure offer_snapshots indexes exist exactly once at startup.
    // Failure must NOT crash the API or block /health: log it and continue.
    // Dynamic import: route-layer import-surface audit forbids static imports
    // of offerSnapshotStore.js anywhere reachable from server.js top level.
    try {
      const { getDatabase } = await import('./db/connection.js');
      const { ensureOfferSnapshotIndexes } = await import(
        './services/offerSnapshotStore.js'
      );
      await ensureOfferSnapshotIndexes(getDatabase());
      setSnapshotIndexStatus({ state: 'ok', attemptedAt: new Date().toISOString() });
      logger.info('✓ offer_snapshots indexes ensured');
    } catch (error) {
      setSnapshotIndexStatus({
        state: 'failed',
        attemptedAt: new Date().toISOString(),
        error: error?.message || String(error),
      });
      logger.error(
        { err: error?.message || String(error) },
        'ensureOfferSnapshotIndexes failed — API continues serving',
      );
    }
  }

  // Cron — only when explicitly enabled and we can scrape
  const cronWorkersEnabled = lifecycle.catalogCrawlerEnabled || lifecycle.priceAlertsEnabled;
  if (lifecycle.cronDisabled) {
    logger.info('⊘ Cron schedules disabled (SKIP_CRON=true)');
  } else if (!canScrape) {
    logger.info('⊘ Cron schedules disabled (SCRAPER_ENABLED=false)');
  } else if (!cronWorkersEnabled) {
    logger.info('⊘ Cron schedules disabled (no cron worker flags enabled)');
  } else {
    try {
      startCron({
        catalogCrawlerEnabled: lifecycle.catalogCrawlerEnabled,
        priceAlertsEnabled: lifecycle.priceAlertsEnabled,
      });
    } catch (error) {
      logger.error(error, 'Failed to start cron — API continues serving');
    }
  }

  // Refresh worker
  if (!lifecycle.refreshWorkerEnabled) {
    logger.info('⊘ Refresh worker disabled (REFRESH_WORKER_ENABLED=false)');
  } else if (!canScrape) {
    logger.info('⊘ Refresh worker disabled (SCRAPER_ENABLED=false)');
  } else {
    runForever().catch((error) => {
      logger.error(error, 'Refresh worker loop exited');
    });
  }

  // Search-refresh worker
  if (!lifecycle.searchRefreshEnabled) {
    logger.info('⊘ Search-refresh worker disabled (SEARCH_REFRESH_WORKER_ENABLED=false)');
  } else if (process.env.SKIP_SEARCH_REFRESH === 'true') {
    logger.info('⊘ Search-refresh worker disabled (SKIP_SEARCH_REFRESH=true)');
  } else if (!canScrape) {
    logger.info('⊘ Search-refresh worker disabled (SCRAPER_ENABLED=false)');
  } else {
    runSearchRefreshForever().catch((error) => {
      logger.error(error, 'Search-refresh worker loop exited');
    });
  }

  // Heap watchdog — only where the leaky workers run. Recycles the process
  // cleanly before it hits the hard V8 OOM limit (see memoryWatchdog.js).
  const workersRunning = canScrape && (lifecycle.refreshWorkerEnabled || lifecycle.searchRefreshEnabled || cronWorkersEnabled);
  if (workersRunning) {
    startMemoryWatchdog({
      onDrain: () => {
        stopRefreshWorker();
        stopSearchRefreshWorker();
      },
    });
  }

  // Sitemap watcher — lightweight change detection, gated on the refresh
  // worker because changed ASINs still require a downstream Malta-context
  // hydration scrape.
  if (!lifecycle.sitemapWatcherEnabled) {
    logger.info('⊘ Sitemap watcher disabled (SITEMAP_WATCHER_ENABLED=false)');
  } else if (!canScrape || !lifecycle.refreshWorkerEnabled) {
    logger.info('⊘ Sitemap watcher disabled (refresh worker consumer unavailable)');
  } else {
    const { getDatabase } = await import('./db/connection.js');
    const db = getDatabase();
    const isAsinTracked = async (asin) => {
      try {
        const doc = await db.collection('products').findOne(
          { asin: asin.toUpperCase() },
          { projection: { _id: 1 } }
        );
        return !!doc;
      } catch (err) {
        logger.warn({ asin, err: err.message }, 'isAsinTracked lookup failed');
        throw err;
      }
    };
    runSitemapWatcherForever({ db, isAsinTracked }).catch((error) => {
      logger.error(error, 'Sitemap watcher loop exited');
    });
  }

  // Consensus worker — drains pending_consensus by running a second
  // scrape on an independent session. scrapeFn + writeFn are NOT yet
  // wired (Phase 5c bindings depend on PR #44 priceSanity + the snapshot
  // write hook). Until then, the worker is gated off by default. When
  // the bindings land, this block flips on by setting
  // CONSENSUS_WORKER_ENABLED=true plus the binding-module env vars.
  if (!lifecycle.consensusWorkerEnabled) {
    logger.info('⊘ Consensus worker disabled (CONSENSUS_WORKER_ENABLED=false)');
  } else if (!canScrape) {
    logger.info('⊘ Consensus worker disabled (SCRAPER_ENABLED=false)');
  } else {
    // Lazy import — the bindings module is the future Phase 5c surface.
    // Until it exists, the consensus worker logs and refuses to start
    // even if the flag is on (prevents accidental enable in prod).
    logger.warn('⊘ Consensus worker bindings not yet implemented (Phase 5c). Flag is on but worker will not start.');
    void runConsensusWorkerForever; // keep import referenced
  }
}

async function startServer() {
  try {
    if (process.env.NODE_ENV === 'production' && process.env.SKIP_DB === 'true') {
      throw new Error('SKIP_DB=true is not permitted in production — this would silently disable all database health checks');
    }

    const egress = assertMaltaEgressReady();
    if (egress.hasProxy) {
      logger.info('✓ Malta egress proxy configured for Amazon scraping');
    } else if (egress.allowNonMaltaEgress) {
      logger.warn('ALLOW_NON_MALTA_EGRESS=true — Amazon scraping may not reflect Malta network egress');
    } else if (egress.scraperDisabled) {
      logger.info('⊘ Amazon scraper disabled (SCRAPER_ENABLED=false)');
    }

    // Start server FIRST — never block app.listen on Mongo or workers.
    // /health must respond even if Mongo is unreachable or workers fail to spawn.
    const server = app.listen(PORT, () => {
      logger.info(`✓ Backend server running on port ${PORT}`);
      logger.info(`✓ Environment: ${process.env.NODE_ENV || 'development'}`);
      logger.info(`✓ CORS allowed origins: ${ALLOWED_ORIGINS.join(', ')}`);
      logger.info(`\nAvailable endpoints:`);
      logger.info(`  GET  /health                    - Health check`);
      logger.info(`  POST /api/analytics             - Log single event`);
      logger.info(`  POST /api/analytics/batch       - Batch event upload`);
      logger.info(`  GET  /api/analytics/metrics     - Get funnel metrics`);
      logger.info(`  POST /api/discover              - Trigger scraper`);
      logger.info(`  GET  /api/discover/cache-stats  - Cache statistics`);
    });

    // Deferred bring-up — runs AFTER listen so /health is reachable even if
    // Mongo or worker init hangs or throws. Worker failures must not crash
    // the API process.
    void bringUpInfrastructure().catch((error) => {
      logger.error(error, 'Background infrastructure bring-up failed (API still serving)');
    });

    // Graceful shutdown
    process.on('SIGTERM', () => {
      logger.info('SIGTERM received, shutting down gracefully');
      stopRefreshWorker();
      stopSearchRefreshWorker();
      stopSitemapWatcher();
      stopConsensusWorker();
      server.close(() => {
        logger.info('Server closed');
        process.exit(0);
      });
    });

    process.on('SIGINT', () => {
      logger.info('SIGINT received, shutting down gracefully');
      stopRefreshWorker();
      stopSearchRefreshWorker();
      stopSitemapWatcher();
      stopConsensusWorker();
      server.close(() => {
        logger.info('Server closed');
        process.exit(0);
      });
    });
  } catch (error) {
    logger.error(error, 'Failed to start server');
    process.exit(1);
  }
}

startServer();

export default app;
