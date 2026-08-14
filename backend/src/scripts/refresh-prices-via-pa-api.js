import 'dotenv/config';
import { connectDatabase, disconnectDatabase, getDatabase } from '../db/connection.js';
import { hydrateBasePricesViaPaApi } from '../services/paApiClient.js';
import { logger } from '../utils/logger.js';

const BATCH_SIZE = 10;
const RATE_LIMIT_MS = 1100;
const MAX_AGE_HOURS = 6;
const TRACKED_MARKETPLACES = ['DE', 'IT'];

async function main() {
  if (!process.env.AMAZON_PAAPI_ACCESS_KEY) {
    logger.info('PA API price refresh skipped — AMAZON_PAAPI_ACCESS_KEY not set');
    return;
  }

  await connectDatabase();
  const db = getDatabase();

  const cutoff = new Date(Date.now() - MAX_AGE_HOURS * 3600 * 1000);

  const staleProducts = await db.collection('products').find({
    prices: {
      $elemMatch: {
        marketplace: { $in: TRACKED_MARKETPLACES },
        needsHydration: false,
        $or: [
          { lastChecked: { $lt: cutoff } },
          { lastChecked: null },
          { basePrice: null },
        ],
      },
    },
  }).project({ asin: 1 }).limit(5000).toArray();

  const asins = [...new Set(staleProducts.map((p) => p.asin))];
  logger.info({ count: asins.length }, 'PA API price refresh starting');

  let updated = 0;
  let failed = 0;

  for (let i = 0; i < asins.length; i += BATCH_SIZE) {
    const batch = asins.slice(i, i + BATCH_SIZE);

    for (const marketplace of TRACKED_MARKETPLACES) {
      try {
        const prices = await hydrateBasePricesViaPaApi(batch, marketplace);

        for (const [asin, data] of Object.entries(prices)) {
          await db.collection('products').updateOne(
            { asin, 'prices.marketplace': marketplace },
            {
              $set: {
                'prices.$.basePrice': data.basePrice,
                'prices.$.currency': data.currency,
                'prices.$.basePriceSource': 'pa-api',
                'prices.$.lastChecked': new Date(),
              },
            }
          );
          updated++;
        }
      } catch (err) {
        failed++;
        logger.warn({ batch, marketplace, err: err?.message }, 'PA API batch failed');
      }

      await new Promise((r) => setTimeout(r, RATE_LIMIT_MS));
    }

    if (i % 100 === 0 && i > 0) {
      logger.info({ processed: i, total: asins.length, updated, failed }, 'PA API refresh progress');
    }
  }

  logger.info({ updated, failed, total: asins.length }, 'PA API price refresh complete');
  await disconnectDatabase();
}

main().catch((err) => {
  logger.error(err, 'PA API price refresh fatal');
  process.exit(1);
});
