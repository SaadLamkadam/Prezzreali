import { logger } from '../utils/logger.js';
import { getDatabase } from '../db/connection.js';

/**
 * Record a product view to determine popularity tiers.
 */
export async function recordProductView(asin) {
  if (!asin) return;
  try {
    const db = getDatabase();
    await db.collection('product_views').insertOne({
      asin: String(asin).toUpperCase(),
      viewedAt: new Date(),
    });
  } catch (err) {
    logger.warn({ err: err.message, asin }, 'Failed to record product view');
  }
}

/**
 * Re-evaluate and update product tiers (HOT, WARM, COLD) based on views in the last 24h.
 */
export async function updateProductTiers(db) {
  const lookbackMs = 24 * 60 * 60 * 1000; // 24 hours
  const cutoff = new Date(Date.now() - lookbackMs);

  try {
    // 1. Clean up old view records so the collection doesn't grow infinitely
    await db.collection('product_views').deleteMany({ viewedAt: { $lt: cutoff } });

    // 2. Aggregate views per ASIN in the last 24h
    const views = await db.collection('product_views')
      .aggregate([
        { $match: { viewedAt: { $gte: cutoff } } },
        { $group: { _id: '$asin', count: { $sum: 1 } } }
      ])
      .toArray();

    // 3. Reset all currently HOT or WARM products to COLD
    // We only downgrade those that are currently elevated to minimize write volume.
    await db.collection('products').updateMany(
      { tier: { $in: ['HOT', 'WARM'] } },
      { $set: { tier: 'COLD' } }
    );

    const hotAsins = [];
    const warmAsins = [];

    for (const v of views) {
      if (v.count > 100) {
        hotAsins.push(v._id);
      } else if (v.count >= 10) {
        warmAsins.push(v._id);
      }
    }

    // 4. Upgrade products to HOT or WARM
    if (hotAsins.length > 0) {
      await db.collection('products').updateMany(
        { asin: { $in: hotAsins } },
        { $set: { tier: 'HOT' } }
      );
    }

    if (warmAsins.length > 0) {
      await db.collection('products').updateMany(
        { asin: { $in: warmAsins } },
        { $set: { tier: 'WARM' } }
      );
    }

    logger.info({ hotCount: hotAsins.length, warmCount: warmAsins.length }, 'Product tiers updated');
    return { hotCount: hotAsins.length, warmCount: warmAsins.length };
  } catch (err) {
    logger.error({ err: err.message }, 'Failed to update product tiers');
    throw err;
  }
}
