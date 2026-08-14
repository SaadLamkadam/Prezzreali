// MongoDB initialization script
// Creates initial collections and sample data

db = db.getSiblingDB('malta-price-compare');

// Create collections with validation schemas
db.createCollection('analytics_events', {
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['type', 'sessionId', 'timestamp'],
      properties: {
        type: { bsonType: 'string' },
        timestamp: { bsonType: 'long' },
        sessionId: { bsonType: 'string' },
        userId: { bsonType: ['string', 'null'] },
        data: { bsonType: 'object' },
        receivedAt: { bsonType: 'date' },
        ipAddress: { bsonType: 'string' },
        userAgent: { bsonType: 'string' },
      },
    },
  },
});

db.createCollection('scraper_cache');
db.createCollection('search_cache');
db.createCollection('products');
db.createCollection('refresh_jobs');
db.createCollection('sitemap_state');
db.createCollection('sitemap_http_state');
db.createCollection('refresh_intent_events');
db.createCollection('affiliate_links', {
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['asin', 'marketplace'],
      properties: {
        asin: { bsonType: 'string' },
        marketplace: { bsonType: 'string' },
        affiliateUrl: { bsonType: 'string' },
        commission: { bsonType: 'double' },
        network: { bsonType: 'string' },
        createdAt: { bsonType: 'date' },
        updatedAt: { bsonType: 'date' },
      },
    },
  },
});

// Create indexes
db.analytics_events.createIndex({ sessionId: 1 });
db.analytics_events.createIndex({ userId: 1 });
db.analytics_events.createIndex({ type: 1 });
db.analytics_events.createIndex({ timestamp: 1 });
db.analytics_events.createIndex({ receivedAt: 1 }, { expireAfterSeconds: 7776000 }); // 90 days

db.scraper_cache.createIndex({ query: 1, marketplaces: 1 });
db.scraper_cache.createIndex({ createdAt: 1 }, { expireAfterSeconds: 3600 }); // 1 hour

db.search_cache.createIndex({ query: 1 }, { unique: true });
db.search_cache.createIndex({ query: 1, cachedAt: -1 });

db.products.createIndex({ canonicalTitle: 1 });
db.products.createIndex({ asin: 1 }, { unique: true });

db.refresh_jobs.createIndex({ status: 1, priority: -1, scheduledFor: 1 });
db.refresh_jobs.createIndex({ status: 1, scheduledFor: 1, priority: -1 });
db.refresh_jobs.createIndex({ status: 1, lockExpiresAt: 1 });
db.refresh_jobs.createIndex({ type: 1, asin: 1, marketplace: 1, mode: 1, status: 1 });
db.refresh_jobs.createIndex(
  { finishedAt: 1 },
  {
    expireAfterSeconds: 7 * 24 * 60 * 60,
    partialFilterExpression: { status: { $in: ['completed', 'failed_terminal'] } },
    name: 'ttl_completed_jobs',
  }
);

db.sitemap_state.createIndex({ asin: 1, marketplace: 1 }, { unique: true });
db.sitemap_http_state.createIndex({ url: 1 }, { unique: true });
db.refresh_intent_events.createIndex({ asin: 1, marketplace: 1, occurredAt: -1 });
db.refresh_intent_events.createIndex(
  { occurredAt: 1 },
  { name: 'refresh_intent_occurredAt_ttl', expireAfterSeconds: 90 * 24 * 60 * 60 }
);

db.affiliate_links.createIndex({ asin: 1, marketplace: 1 }, { unique: true });
db.affiliate_links.createIndex({ createdAt: 1 });

print('✓ Collections created and indexed');
