/**
 * Price history service — append-only snapshots per (asin, marketplace).
 *
 * Every successful hydration appends to price_history. The TTL index
 * auto-prunes entries older than 90 days. The rolling window and Z-score
 * functions let runPriceDriftDetection flag anomalies relative to recent
 * history rather than only relative to the current cross-marketplace spread.
 *
 * Why append-only: mutating the products.prices[] row destroys the history.
 * This collection preserves the time series without touching the canonical row.
 */

/**
 * Append one price snapshot to the price_history collection.
 *
 * @param {object} db - MongoDB Db instance
 * @param {string} asin
 * @param {string} marketplace - 'DE' | 'IT' | 'FR' | 'ES'
 * @param {object} priceRow - the hydrated price row (must contain basePrice)
 * @returns {Promise<void>}
 */
export async function appendPriceSnapshot(db, asin, marketplace, priceRow) {
  if (!db || !asin || !marketplace) {
    throw new Error('appendPriceSnapshot: db, asin, and marketplace are required');
  }
  if (typeof priceRow.basePrice !== 'number' || !Number.isFinite(priceRow.basePrice)) {
    // Skip null / non-finite prices — no point recording unparseable data.
    return;
  }
  await db.collection('price_history').insertOne({
    asin: String(asin).toUpperCase(),
    marketplace,
    basePrice: priceRow.basePrice,
    timestamp: new Date(),
    sourceMethod: priceRow.source ?? priceRow.verificationTier ?? null,
  });
}

/**
 * Return price snapshots for (asin, marketplace) within the last `days` days,
 * sorted ascending by timestamp.
 *
 * @param {object} db - MongoDB Db instance
 * @param {string} asin
 * @param {string} marketplace
 * @param {number} [days=30]
 * @returns {Promise<Array<{basePrice: number, timestamp: Date}>>}
 */
export async function getRollingWindow(db, asin, marketplace, days = 30) {
  if (!db || !asin || !marketplace) {
    throw new Error('getRollingWindow: db, asin, and marketplace are required');
  }
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  return db
    .collection('price_history')
    .find(
      {
        asin: String(asin).toUpperCase(),
        marketplace,
        timestamp: { $gte: cutoff },
        basePrice: { $type: 'number' },
      },
      { projection: { basePrice: 1, timestamp: 1, _id: 0 } }
    )
    .sort({ timestamp: 1 })
    .toArray();
}

/**
 * Compute Z-score for currentPrice against a historical window.
 *
 * Returns null when the window has fewer than 5 entries — the sample is too
 * small for a meaningful Z-score and would produce misleading signals.
 *
 * A negative Z-score means the price is below the rolling mean (potential deal).
 *
 * @param {number} currentPrice
 * @param {Array<{basePrice: number}>} window - array of historical price rows
 * @returns {{ zScore: number, mean: number, stddev: number, sampleSize: number } | null}
 */
export function computeZScore(currentPrice, window) {
  if (!Array.isArray(window) || window.length < 5) return null;
  if (typeof currentPrice !== 'number' || !Number.isFinite(currentPrice)) return null;

  const values = window.map((r) => r.basePrice).filter((v) => typeof v === 'number' && Number.isFinite(v));
  if (values.length < 5) return null;

  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
  const stddev = Math.sqrt(variance);

  // Guard against divide-by-zero when all prices are identical.
  if (stddev === 0) {
    return { zScore: 0, mean, stddev: 0, sampleSize: values.length };
  }

  const zScore = (currentPrice - mean) / stddev;
  return { zScore, mean, stddev, sampleSize: values.length };
}
