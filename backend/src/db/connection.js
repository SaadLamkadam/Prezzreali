import { MongoClient, ServerApiVersion } from 'mongodb';
import { logger } from '../utils/logger.js';

let client = null;
let db = null;

function resolveMongoUri() {
  const uri = process.env.MONGODB_URI || '';
  // Accept the URI only if it contains a hostname (more than just the scheme)
  if (uri.length > 'mongodb://'.length) return uri;
  // Fall back to assembling from Railway's individual component variables
  const user = encodeURIComponent(process.env.MONGODB_USER || 'admin');
  const pass = encodeURIComponent(process.env.MONGODB_PASSWORD || 'changeme');
  const host = process.env.MONGODB_HOST || process.env.MONGOHOST || 'mongodb.railway.internal';
  const port = process.env.MONGODB_PORT || '27017';
  const db   = process.env.MONGODB_DB   || 'malta_price_compare';
  return `mongodb://${user}:${pass}@${host}:${port}/${db}?authSource=admin`;
}

const MONGODB_URI = resolveMongoUri();

export async function connectDatabase() {
  if (client && db) {
    logger.info('Using existing database connection');
    return db;
  }

  try {
    // serverApi.strict is Atlas-only; turn it off so self-hosted MongoDB works.
    const useStrictApi = process.env.MONGO_STRICT_API === 'true';
    client = new MongoClient(MONGODB_URI, {
      ...(useStrictApi && {
        serverApi: { version: ServerApiVersion.v1, strict: true, deprecationErrors: true },
      }),
      maxPoolSize: 10,
      minPoolSize: 2,
      maxIdleTimeMS: 30000,
    });

    await client.connect();
    db = client.db(process.env.MONGODB_DB || 'malta_price_compare');

    // Create indexes
    await createIndexes();

    logger.info('✓ Connected to MongoDB');
    return db;
  } catch (error) {
    logger.error(error, 'Failed to connect to MongoDB');
    throw error;
  }
}

export function getDatabase() {
  if (!db) {
    throw new Error('Database not connected. Call connectDatabase() first.');
  }
  return db;
}

export function getClient() {
  if (!client) {
    throw new Error('MongoDB client not initialized. Call connectDatabase() first.');
  }
  return client;
}

async function createIndexes() {
  try {
    const db = getDatabase();

    // Analytics events collection indexes
    const eventsCollection = db.collection('analytics_events');
    await eventsCollection.createIndex({ sessionId: 1 });
    await eventsCollection.createIndex({ userId: 1 });
    await eventsCollection.createIndex({ type: 1 });
    await eventsCollection.createIndex({ timestamp: 1 });
    await eventsCollection.createIndex({ 'data.query': 1 });
    // TTL index - auto-delete old events after 90 days. Use receivedAt because
    // MongoDB TTL indexes require a Date field; timestamp is stored as a number.
    await eventsCollection.createIndex(
      { receivedAt: 1 },
      { name: 'analytics_events_receivedAt_ttl', expireAfterSeconds: 7776000 }
    );

    // Scraper cache collection indexes (legacy)
    const cacheCollection = db.collection('scraper_cache');
    await cacheCollection.createIndex({ query: 1, marketplaces: 1 }, { unique: false });
    await cacheCollection.createIndex({ createdAt: 1 }, { expireAfterSeconds: 3600 }); // 1 hour TTL

    await db.collection('sitemap_state').createIndex(
      { asin: 1, marketplace: 1 },
      { unique: true }
    );
    await db.collection('sitemap_http_state').createIndex({ url: 1 }, { unique: true });

    // Search cache — query-level result envelopes for cache-ahead-of-demand.
    // Unique on lower-cased query so duplicate writes upsert. TTL on cachedAt
    // auto-prunes entries after 24 h: serving stale data is a feature for
    // ~1 h, beyond that it's a liability and should be rescraped.
    const searchCacheCollection = db.collection('search_cache');
    await searchCacheCollection.createIndex({ query: 1 }, { unique: true });
    await searchCacheCollection.createIndex({ query: 1, cachedAt: -1 });
    await searchCacheCollection.createIndex(
      { cachedAt: 1 },
      { name: 'search_cache_cachedAt_ttl', expireAfterSeconds: 24 * 60 * 60 }
    );

    await db.collection('products').createIndex({ canonicalTitle: 1 });

    // Hot queries — the curated list the background refresh worker cycles
    // through. Compound index on `lastRefreshedAt` lets the worker pick the
    // oldest entry off the queue in O(log n). `query` is unique so the
    // weekly derivation upsert never duplicates rows.
    const hotQueriesCollection = db.collection('hot_queries');
    await hotQueriesCollection.createIndex({ query: 1 }, { unique: true });
    await hotQueriesCollection.createIndex({ lastRefreshedAt: 1 });
    await hotQueriesCollection.createIndex({ priority: -1, lastRefreshedAt: 1 });

    // Cache-metrics hourly rollups — operator dashboard history. Unique on
    // `hour` so flushes upsert into the same bucket. TTL of 90 days so the
    // collection stays bounded.
    const cacheMetricsCollection = db.collection('cache_metrics_hourly');
    await cacheMetricsCollection.createIndex(
      { hour: 1 },
      { unique: true, expireAfterSeconds: 90 * 24 * 60 * 60 }
    );

    // Worker metrics hourly rollups (S17) — same shape as cache_metrics
    // for the operator dashboard. 90-day TTL bounds storage.
    const workerMetricsCollection = db.collection('worker_metrics_hourly');
    await workerMetricsCollection.createIndex(
      { hour: 1 },
      { unique: true, expireAfterSeconds: 90 * 24 * 60 * 60 }
    );

    // Click-through observations — append-only, one row per affiliate
    // redirect with the figures the user trusted at click time. The
    // daily aggregator reads this to build the price-drift histogram and
    // the inferred-free-shipping false-positive monitor. TTL of 90 days
    // keeps the sample size large enough for trend analysis without
    // hoarding raw observations forever.
    const clickthroughCollection = db.collection('clickthrough_observations');
    await clickthroughCollection.createIndex({ asin: 1, marketplace: 1 });
    await clickthroughCollection.createIndex(
      { clickedAt: 1 },
      { name: 'clickthrough_clickedAt_ttl', expireAfterSeconds: 90 * 24 * 60 * 60 }
    );
    // Survey response lookup (S15) — sparse so the index only carries
    // observations that actually have a clickId. Unique would be too
    // strict (two redirects with the same client UUID will rarely happen
    // but we don't want the second to 500); non-unique avoids that.
    await clickthroughCollection.createIndex(
      { clickId: 1 },
      { sparse: true, name: 'clickthrough_clickId' }
    );

    const refreshIntentCollection = db.collection('refresh_intent_events');
    await refreshIntentCollection.createIndex({ asin: 1, marketplace: 1, occurredAt: -1 });
    await refreshIntentCollection.createIndex(
      { occurredAt: 1 },
      { name: 'refresh_intent_occurredAt_ttl', expireAfterSeconds: 90 * 24 * 60 * 60 }
    );

    // Daily data-quality rollups — one row per UTC day. Backs the
    // /about/data-quality page (future) and the FP alert. Unique on
    // `day`. TTL 365 days for historical trend.
    const dataQualityDaily = db.collection('data_quality_daily');
    await dataQualityDaily.createIndex({ day: 1 }, { unique: true });
    await dataQualityDaily.createIndex(
      { day: 1 },
      { name: 'data_quality_day_ttl', expireAfterSeconds: 365 * 24 * 60 * 60 }
    );

    // Affiliate links collection indexes
    const affiliateCollection = db.collection('affiliate_links');
    await affiliateCollection.createIndex({ asin: 1, marketplace: 1 }, { unique: true });
    await affiliateCollection.createIndex({ createdAt: 1 });

    // Users collection
    const usersCollection = db.collection('users');
    await usersCollection.createIndex({ email: 1 }, { unique: true });

    // Affiliate configs
    const affiliateConfigsCollection = db.collection('affiliate_configs');
    await affiliateConfigsCollection.createIndex({ marketplace: 1 }, { unique: true });

    // Products catalog — including nested price array indexes for catalog crawler
    const productsCollection = db.collection('products');
    await productsCollection.createIndex({ asin: 1 }, { unique: true });
    await productsCollection.createIndex({ category: 1 });
    await productsCollection.createIndex({ featured: 1, createdAt: -1 });
    // Catalog crawler indexes — find stale products for hourly re-enqueue
    await productsCollection.createIndex({ 'prices.lastChecked': 1 });
    await productsCollection.createIndex({ 'prices.needsHydration': 1 });
    await productsCollection.createIndex({ 'prices.marketplace': 1 });

    // Marketplace offers — one per (asin, marketplace)
    const offersCollection = db.collection('marketplace_offers');
    await offersCollection.createIndex({ asin: 1, marketplace: 1 }, { unique: true });
    await offersCollection.createIndex({ fetchedAt: 1 });

    // Delivery quotes — TTL on expiresAt auto-removes stale quotes
    const quotesCollection = db.collection('delivery_quotes');
    await quotesCollection.createIndex(
      { asin: 1, marketplace: 1, destinationProfileId: 1 },
      { unique: true }
    );
    await quotesCollection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });

    // Refresh jobs — TTL on completed/failed jobs older than 7 days
    const jobsCollection = db.collection('refresh_jobs');
    await jobsCollection.createIndex({ status: 1, priority: -1, scheduledFor: 1 });
    await jobsCollection.createIndex({ status: 1, scheduledFor: 1, priority: -1 });
    await jobsCollection.createIndex({ status: 1, lockExpiresAt: 1 });
    await jobsCollection.createIndex({ type: 1, asin: 1, marketplace: 1, mode: 1, status: 1 });
    await jobsCollection.createIndex(
      { finishedAt: 1 },
      {
        expireAfterSeconds: 7 * 24 * 60 * 60,
        partialFilterExpression: {
          status: { $in: ['completed', 'failed_terminal'] },
        },
        name: 'ttl_completed_jobs',
      }
    );

    // Destination profiles
    const destCollection = db.collection('destination_profiles');
    await destCollection.createIndex({ country: 1, isDefault: 1 });

    // Product alerts
    const alertsCollection = db.collection('product_alerts');
    await alertsCollection.createIndex(
      { email: 1, canonical_product_id: 1, search_query: 1 },
      { unique: true }
    );
    await alertsCollection.createIndex({ canonical_product_id: 1 });
    await alertsCollection.createIndex({ notified: 1 });

    // Search misses — queries that returned zero results. Used to drive
    // catalog growth: trending misses become seed URLs for the crawler.
    // Unique on query so upsert increments missCount. TTL of 30 days keeps
    // the collection bounded and focuses on recent product discovery signals.
    const searchMissesCollection = db.collection('search_misses');
    await searchMissesCollection.createIndex({ query: 1 }, { unique: true });
    await searchMissesCollection.createIndex({ missCount: -1, lastMissedAt: -1 });
    await searchMissesCollection.createIndex(
      { lastMissedAt: 1 },
      { name: 'search_misses_ttl', expireAfterSeconds: 30 * 24 * 60 * 60 }
    );

    // cron_runs — append-only heartbeat log written by every scheduled job and
    // the backup script. cronHealthCheck and /health/deep both query it with
    // {name, status, sort:{finishedAt:-1}}. Without indexes this scan degrades
    // as the collection grows (~20+ rows/day). TTL of 30 days bounds storage
    // while keeping enough history for trend analysis.
    const cronRunsCollection = db.collection('cron_runs');
    await cronRunsCollection.createIndex(
      { name: 1, status: 1, finishedAt: -1 },
      { name: 'cron_runs_name_status_finished' }
    );
    await cronRunsCollection.createIndex(
      { finishedAt: 1 },
      { name: 'cron_runs_finishedAt_ttl', expireAfterSeconds: 30 * 24 * 60 * 60 }
    );

    // backup_runs — written by backup-mongo.sh on each run (success or failure).
    // Same query pattern as cron_runs: find latest by name + status.
    const backupRunsCollection = db.collection('backup_runs');
    await backupRunsCollection.createIndex(
      { name: 1, status: 1, finishedAt: -1 },
      { name: 'backup_runs_name_status_finished' }
    );
    await backupRunsCollection.createIndex(
      { finishedAt: 1 },
      { name: 'backup_runs_finishedAt_ttl', expireAfterSeconds: 90 * 24 * 60 * 60 }
    );

    // Price history — append-only snapshots per (asin, marketplace).
    // TTL index auto-prunes entries older than 90 days. Compound index on
    // (asin, marketplace, timestamp) backs getRollingWindow efficiently.
    const priceHistoryCollection = db.collection('price_history');
    await priceHistoryCollection.createIndex(
      { timestamp: 1 },
      { name: 'price_history_timestamp_ttl', expireAfterSeconds: 90 * 24 * 3600 }
    );
    await priceHistoryCollection.createIndex(
      { asin: 1, marketplace: 1, timestamp: -1 },
      { name: 'price_history_asin_marketplace_timestamp' }
    );

    logger.info('✓ Database indexes created');
  } catch (error) {
    logger.warn(error, 'Error creating indexes (may already exist)');
  }
}

export async function disconnectDatabase() {
  if (client) {
    await client.close();
    client = null;
    db = null;
    logger.info('✓ Disconnected from MongoDB');
  }
}
