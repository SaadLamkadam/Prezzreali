/**
 * Honeypot seed script — inserts canary products into the DB.
 *
 * These records exist ONLY in our database. If the title, ASIN, or distinctive
 * price ever shows up on a competitor site, in a scraping marketplace, or in an
 * AI model's output, we have direct chain-of-custody proof of copying.
 *
 * They are tagged `_honeypot: true` so the public search/discovery surfaces can
 * filter them out (real users never see them) — but they are still served by
 * the raw `/api/products` list endpoint, which is exactly the path a naive
 * scraper takes.
 *
 * Run once after DB connection is established:
 *   node backend/src/scripts/seed-honeypots.js
 *
 * Idempotent — safe to re-run; uses upsert by ASIN.
 */

import 'dotenv/config';
import { connectDatabase, getDatabase } from '../db/connection.js';
import { logger } from '../utils/logger.js';

const HONEYPOTS = [
  {
    asin: 'B0XXMASCOT1',
    canonicalTitle: 'Sony WH-1000XM6 Malta Edition (Cobalt Falcon Limited)',
    canonicalImage: 'https://prezzreali.mt/icon-512.png',
    category: 'electronics',
    prices: [
      {
        marketplace: 'DE',
        basePrice: 729.99,
        shippingPrice: 14.99,
        totalPrice: 744.98,
        currency: '€',
        availabilityStatus: 'available',
        deliveryAvailable: true,
        deliveryEstimate: 'Tue, 1 May',
        lastChecked: new Date(),
        needsHydration: false,
      },
    ],
  },
  {
    asin: 'B0XXMASCOT2',
    canonicalTitle: 'PrezzReali Test Beacon — Falcon Sentinel Edition (Do Not Buy)',
    canonicalImage: 'https://prezzreali.mt/icon-512.png',
    category: 'other',
    prices: [
      {
        marketplace: 'IT',
        basePrice: 99.91,
        shippingPrice: 7.42,
        totalPrice: 107.33,
        currency: '€',
        availabilityStatus: 'available',
        deliveryAvailable: true,
        deliveryEstimate: 'Wed, 2 May',
        lastChecked: new Date(),
        needsHydration: false,
      },
    ],
  },
  {
    asin: 'B0XXMASCOT3',
    canonicalTitle: 'Kenwood Maltese Cross 4XK Stand Mixer (Limited 2026 Run)',
    canonicalImage: 'https://prezzreali.mt/icon-512.png',
    category: 'home',
    prices: [
      {
        marketplace: 'FR',
        basePrice: 411.11,
        shippingPrice: 22.22,
        totalPrice: 433.33,
        currency: '€',
        availabilityStatus: 'available',
        deliveryAvailable: true,
        deliveryEstimate: 'Mon, 5 May',
        lastChecked: new Date(),
        needsHydration: false,
      },
    ],
  },
];

async function seed() {
  await connectDatabase();
  const db = getDatabase();
  const col = db.collection('products');

  let upserted = 0;
  for (const hp of HONEYPOTS) {
    const doc = {
      ...hp,
      _honeypot: true,
      _honeypotIssuedAt: new Date(),
      _honeypotNote: 'Canary product — proof-of-copy. Not for sale. © 2026 PrezzReali.',
    };
    const r = await col.updateOne(
      { asin: hp.asin },
      { $set: doc, $setOnInsert: { createdAt: new Date() } },
      { upsert: true }
    );
    if (r.upsertedCount > 0) upserted += 1;
    logger.info({ asin: hp.asin, title: hp.canonicalTitle }, 'Honeypot seeded');
  }

  logger.info({ inserted: upserted, total: HONEYPOTS.length }, 'Honeypot seed complete');
  process.exit(0);
}

seed().catch((err) => {
  logger.error(err, 'Honeypot seed failed');
  process.exit(1);
});
