/**
 * One-shot catalog bootstrap.
 *
 * Inserts stub rows for well-known popular ASINs and enqueues them for
 * hydration. Use this to seed a fresh environment before the nightly
 * buildCatalog() cron has had a chance to run.
 *
 * Run:
 *   MONGODB_URI=mongodb://admin:changeme@localhost:27017/malta-price-compare?authSource=admin \
 *     node src/scripts/bootstrap-catalog.js
 *
 * The worker will fill in real prices — this script just queues the work.
 */

import 'dotenv/config';
import { connectDatabase, disconnectDatabase, getDatabase } from '../db/connection.js';
import { enqueue, PRIORITY } from '../services/refreshQueue.js';

const MARKETPLACES = ['DE', 'IT', 'FR', 'ES'];

// Well-known ASINs across popular categories — verified to exist on amazon.de
const SEED_ASINS = [
  // Headphones / Audio
  'B09V3KXJPB', // Sony WH-1000XM5
  'B09G9HD6PD', // Sony WH-1000XM4
  'B0BDHWDR12', // Apple AirPods Pro 2nd gen
  'B07Q1C56J3', // Jabra Elite 75t

  // Smartphones
  'B0CHX2F5QR', // Apple iPhone 15 128GB Black
  'B0CHX1W1XY', // Apple iPhone 15 Plus 256GB
  'B0D4W5PRN2', // Samsung Galaxy S24
  'B0CL5KFKHR', // Samsung Galaxy S24+

  // Laptops / Computers
  'B0BSHF7WHW', // Apple MacBook Air M2
  'B0BN5F5NDL', // Apple MacBook Pro 14" M2
  'B09NR4MQYF', // Dell XPS 15

  // Tablets
  'B09G9HDJ4B', // Apple iPad 10th gen
  'B09M3QR4PN', // Apple iPad Pro 12.9"
  'B0CQXBCH2X', // Samsung Galaxy Tab S9

  // Kitchen
  'B07FZTMFBS', // Instant Pot Duo 7-in-1
  'B09W2VRMM4', // Nespresso Vertuo Next

  // Gaming
  'B09DFCB66R', // PlayStation 5 (disc)
  'B0CHR3QBQB', // Xbox Series X

  // Smart Home
  'B09B8RVKGW', // Echo Dot 5th gen
  'B0BKW9YH1F', // Ring Video Doorbell 4
];

async function main() {
  await connectDatabase();
  const db = getDatabase();
  const products = db.collection('products');
  const queue = db.collection('refresh_jobs');

  // Check existing catalog size
  const existing = await products.countDocuments();
  console.log(`Current catalog: ${existing} products`);

  let inserted = 0;
  let enqueued = 0;

  for (const asin of SEED_ASINS) {
    for (const mp of MARKETPLACES) {
      // Only add price row if it doesn't exist for this marketplace
      const already = await products.findOne({ asin, 'prices.marketplace': mp });

      await products.updateOne(
        { asin },
        {
          $setOnInsert: { asin, title: `[${asin}]`, createdAt: new Date() },
        },
        { upsert: true }
      );

      if (!already) {
        await products.updateOne(
          { asin, 'prices.marketplace': { $ne: mp } },
          {
            $push: {
              prices: {
                marketplace: mp,
                basePrice: null,
                shippingPrice: null,
                totalPrice: null,
                availabilityStatus: null,
                needsHydration: true,
                lastChecked: null,
              },
            },
          }
        );
        inserted++;
      }

      // Skip if already queued
      const inQueue = await queue.findOne({ asin, marketplace: mp, status: { $in: ['pending', 'processing'] } });
      if (!inQueue) {
        await enqueue({ type: 'hydrate', asin, marketplace: mp, priority: PRIORITY.NORMAL });
        enqueued++;
      }
    }
  }

  const after = await products.countDocuments();
  const queued = await queue.countDocuments({ status: 'pending' });

  console.log(`\nBootstrap complete:`);
  console.log(`  ASINs seeded : ${SEED_ASINS.length}`);
  console.log(`  Price rows   : ${inserted} new`);
  console.log(`  Jobs enqueued: ${enqueued}`);
  console.log(`  Catalog total: ${after} products`);
  console.log(`  Queue pending: ${queued} jobs`);
  console.log(`\nThe worker will hydrate prices over the next few minutes.`);

  await disconnectDatabase();
}

main().catch(async (err) => {
  console.error('Bootstrap FAILED:', err.message);
  try { await disconnectDatabase(); } catch {}
  process.exit(1);
});
