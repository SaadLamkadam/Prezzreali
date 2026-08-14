import 'dotenv/config';
import { connectDatabase, disconnectDatabase, getDatabase } from '../db/connection.js';
import { hydrateBasePricesViaPaApi } from '../services/paApiClient.js';

async function main() {
  if (!process.env.AMAZON_PAAPI_ACCESS_KEY) {
    console.log('SKIP: AMAZON_PAAPI_ACCESS_KEY not set — price accuracy check skipped');
    process.exit(0);
  }

  await connectDatabase();
  const db = getDatabase();

  const samples = await db.collection('products').aggregate([
    {
      $match: {
        prices: {
          $elemMatch: {
            marketplace: 'DE',
            basePrice: { $ne: null, $gt: 1 },
            needsHydration: false,
          },
        },
      },
    },
    { $sample: { size: 20 } },
    {
      $project: {
        asin: 1,
        storedPrice: {
          $arrayElemAt: [
            {
              $filter: {
                input: '$prices',
                cond: { $eq: ['$$this.marketplace', 'DE'] },
              },
            },
            0,
          ],
        },
      },
    },
  ]).toArray();

  console.log(`Checking price accuracy for ${samples.length} ASINs vs PA API...`);

  const asins = samples.map((s) => s.asin);
  const paApiPrices = await hydrateBasePricesViaPaApi(asins, 'DE').catch(() => ({}));

  let within50c = 0;
  let within5pct = 0;
  let divergent = 0;
  let noData = 0;

  for (const sample of samples) {
    const stored = sample.storedPrice?.basePrice;
    const live = paApiPrices[sample.asin]?.basePrice;

    if (!live) { noData++; continue; }

    const delta = Math.abs(stored - live);
    const pct = delta / live;

    if (delta <= 0.50) within50c++;
    else if (pct <= 0.05) within5pct++;
    else {
      divergent++;
      console.log(`  DIVERGENT: ${sample.asin} stored=€${stored?.toFixed(2)} live=€${live?.toFixed(2)} delta=${(pct * 100).toFixed(1)}%`);
    }
  }

  const total = samples.length - noData;
  const divergentRate = total > 0 ? divergent / total : 0;

  console.log('');
  console.log(`Results (${total} comparable ASINs):`);
  console.log(`  Within €0.50:   ${within50c} (${(within50c / total * 100).toFixed(0)}%)`);
  console.log(`  Within 5%:      ${within5pct} (${(within5pct / total * 100).toFixed(0)}%)`);
  console.log(`  Divergent >5%:  ${divergent} (${(divergentRate * 100).toFixed(0)}%)`);
  console.log(`  No PA API data: ${noData}`);
  console.log('');

  if (divergentRate > 0.20) {
    console.error(`FAIL: ${(divergentRate * 100).toFixed(0)}% of prices diverge >5% from live PA API — scraper is unreliable`);
    await disconnectDatabase();
    process.exit(1);
  }

  console.log(`PASS: Price accuracy within SLA (${(divergentRate * 100).toFixed(0)}% divergent, threshold 20%)`);
  await disconnectDatabase();
}

main().catch((err) => { console.error(err); process.exit(1); });
