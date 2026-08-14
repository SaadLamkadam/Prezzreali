/**
 * Category coverage gate — exits 0 if all P1 thresholds met, 1 if any P1 fails.
 * P2 thresholds emit warnings but do not block.
 *
 * Run with:  npm run check:categories
 */
import 'dotenv/config';
import { connectDatabase, disconnectDatabase, getDatabase } from '../db/connection.js';

const THRESHOLDS = [
  // P1 — hard gate
  { category: 'AirConditioning',  minAsins: 20,  minBrands: 4,  priority: 1 },
  { category: 'AirPurifiers',     minAsins: 20,  minBrands: 4,  priority: 1 },
  { category: 'Printers',         minAsins: 30,  minBrands: 4,  priority: 1 },
  { category: 'Smartphones',      minAsins: 50,  minBrands: 8,  priority: 1 },
  { category: 'Laptops',          minAsins: 40,  minBrands: 6,  priority: 1 },
  { category: 'CoffeeMachines',   minAsins: 25,  minBrands: 5,  priority: 1 },
  { category: 'Vacuums',          minAsins: 20,  minBrands: 5,  priority: 1 },
  { category: 'SmartHome',        minAsins: 20,  minBrands: 4,  priority: 1 },
  { category: 'Gaming',           minAsins: 20,  minBrands: 4,  priority: 1 },
  { category: 'Audio',            minAsins: 20,  minBrands: 5,  priority: 1 },
  { category: 'Watches',          minAsins: 20,  minBrands: 5,  priority: 1 },
  // P2 — soft gate (warn, don't fail)
  { category: 'HealthDevices',    minAsins: 15,  minBrands: 3,  priority: 2 },
  { category: 'Cameras',          minAsins: 15,  minBrands: 4,  priority: 2 },
  { category: 'Tablets',          minAsins: 10,  minBrands: 3,  priority: 2 },
  { category: 'Networking',       minAsins: 10,  minBrands: 3,  priority: 2 },
  { category: 'Monitors',         minAsins: 15,  minBrands: 4,  priority: 2 },
  { category: 'PersonalCare',     minAsins: 15,  minBrands: 4,  priority: 2 },
  { category: 'Outdoor',          minAsins: 15,  minBrands: 4,  priority: 2 },
  { category: 'Toys',             minAsins: 20,  minBrands: 4,  priority: 2 },
  { category: 'Kitchen',          minAsins: 15,  minBrands: 4,  priority: 2 },
  { category: 'PowerTools',       minAsins: 15,  minBrands: 3,  priority: 2 },
];

async function main() {
  await connectDatabase();
  const db = getDatabase();

  const hardFails = [];
  const warnings = [];
  const rows = [];

  for (const { category, minAsins, minBrands, priority } of THRESHOLDS) {
    const count = await db.collection('products').countDocuments({ category });

    const brandAgg = await db.collection('products').aggregate([
      { $match: { category } },
      {
        $group: {
          _id: {
            $ifNull: [
              '$brand',
              { $arrayElemAt: [{ $split: ['$canonicalTitle', ' '] }, 0] },
            ],
          },
        },
      },
      { $count: 'total' },
    ]).toArray();
    const brandCount = brandAgg[0]?.total ?? 0;

    const asinPass  = count >= minAsins;
    const brandPass = brandCount >= minBrands;
    const pass = asinPass && brandPass;
    const status = pass
      ? 'PASS'
      : (priority === 1 ? `FAIL (P${priority})` : `WARN (P${priority})`);

    rows.push({ category, count, brandCount, minAsins, minBrands, status });

    if (!pass && priority === 1) hardFails.push({ category, count, minAsins, brandCount, minBrands });
    if (!pass && priority === 2) warnings.push({ category, count, minAsins, brandCount, minBrands });
  }

  console.log('\n' + ['Category'.padEnd(22), 'ASINs'.padStart(6), 'Brands'.padStart(7), 'Status'].join('  '));
  console.log('-'.repeat(50));
  for (const r of rows) {
    console.log([
      r.category.padEnd(22),
      String(r.count).padStart(6),
      String(r.brandCount).padStart(7),
      r.status,
    ].join('  '));
  }

  if (warnings.length > 0) {
    console.warn(`\nWARNINGS (P2): ${warnings.map(w => w.category).join(', ')}`);
  }
  if (hardFails.length > 0) {
    console.error(`\nFAILED (P1): ${hardFails.map(f => f.category).join(', ')}`);
    await disconnectDatabase();
    process.exit(1);
  }
  console.log('\nAll P1 category thresholds met.');
  await disconnectDatabase();
  process.exit(0);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
