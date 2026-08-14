import { getDatabase } from '../db/connection.js';
import { getItems as paApiGetItems } from '../services/paApiClient.js';
import { logger } from '../utils/logger.js';

let isRunning = false;

/**
 * Automated background PA-API bulk price hydrator loop.
 * Hydrates up to 36,000 product prices per hour with zero scraping or captchas.
 */
export async function startPaApiAutoHydrator({ intervalMs = 2000 } = {}) {
  if (isRunning) return;
  isRunning = true;

  const accessKey = process.env.AMAZON_PAAPI_ACCESS_KEY;
  const secretKey = process.env.AMAZON_PAAPI_SECRET_KEY;

  if (!accessKey || !secretKey) {
    logger.info('PA-API auto-hydrator inactive (AMAZON_PAAPI_ACCESS_KEY not configured)');
    return;
  }

  logger.info({ intervalMs }, 'Starting PA-API automated bulk price hydrator service');

  const mps = ['DE', 'IT', 'FR', 'ES'];

  (async () => {
    while (isRunning) {
      try {
        const db = getDatabase();
        if (!db) {
          await new Promise((r) => setTimeout(r, 1000));
          continue;
        }

        for (const mp of mps) {
          const res = await db.collection('products').find(
            {
              $or: [
                { prices: { $size: 0 } },
                { 'prices.basePrice': null },
              ],
            },
            { projection: { asin: 1 } }
          ).limit(10).toArray();

          if (res.length === 0) continue;

          const asins = res.map((p) => p.asin).filter(Boolean);
          if (asins.length === 0) continue;

          try {
            const items = await paApiGetItems(asins, mp);
            let updated = 0;
            const now = new Date();

            for (const item of items) {
              if (item && item.basePrice !== null) {
                await db.collection('products').updateOne(
                  { asin: item.asin },
                  {
                    $set: {
                      'prices.$.basePrice': item.basePrice,
                      'prices.$.currency': item.currency || 'EUR',
                      'prices.$.availabilityStatus': item.availabilityStatus || 'available',
                      'prices.$.lastChecked': now,
                      updatedAt: now,
                    },
                  }
                );
                updated++;
              }
            }
            if (updated > 0) {
              logger.info({ mp, count: updated, total: asins.length }, 'PA-API auto-hydrated prices');
            }
          } catch (err) {
            logger.warn({ mp, err: err.message }, 'PA-API batch fetch warning');
          }
        }
      } catch (err) {
        logger.error({ err: err.message }, 'PA-API auto-hydrator tick error');
      }

      await new Promise((r) => setTimeout(r, intervalMs));
    }
  })();
}

export function stopPaApiAutoHydrator() {
  isRunning = false;
}
