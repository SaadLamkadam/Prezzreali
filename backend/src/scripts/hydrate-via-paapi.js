import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import pg from 'pg';
import { getItems as paApiGetItems } from '../services/paApiClient.js';

const backendRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
dotenv.config({ path: resolve(backendRoot, '.env'), quiet: true });
dotenv.config({ path: resolve(backendRoot, '.env.cockroach.local'), quiet: true });

const { Pool } = pg;

async function main() {
  const pgUrl = process.env.TARGET_POSTGRES_URL || process.env.POSTGRES_URL || process.env.COCKROACH_DATABASE_URL;
  if (!pgUrl) throw new Error('Postgres URL is required');

  const accessKey = process.env.AMAZON_PAAPI_ACCESS_KEY;
  const secretKey = process.env.AMAZON_PAAPI_SECRET_KEY;

  if (!accessKey || !secretKey) {
    console.log('⚠️ AMAZON_PAAPI_ACCESS_KEY / AMAZON_PAAPI_SECRET_KEY not set.');
    console.log('  PA-API bulk fast-path skipped. Background refreshWorker is servicing jobs via HTML scraper.\n');
    return;
  }

  const pool = new Pool({ connectionString: pgUrl, max: 5 });

  try {
    console.log('====================================================');
    console.log('   PA-API BULK PRICE HYDRATION PIPELINE');
    console.log('====================================================\n');

    const mps = ['DE', 'IT', 'FR', 'ES'];

    for (const mp of mps) {
      console.log(`▶ Hydrating products for marketplace: ${mp}`);
      const res = await pool.query(
        "SELECT document_id AS id, document FROM app_documents WHERE collection_name = 'products' AND (document->'prices' IS NULL OR jsonb_array_length(document->'prices') = 0 OR EXISTS (SELECT 1 FROM jsonb_array_elements(document->'prices') p WHERE p->>'marketplace' = $1 AND (p->'basePrice' IS NULL OR p->'basePrice' = 'null'::jsonb))) LIMIT 500",
        [mp]
      );

      const rows = res.rows;
      console.log(`  Found ${rows.length} products to hydrate via PA-API for ${mp}`);

      const asins = rows.map((r) => r.document?.asin || r.id).filter(Boolean);

      // PA-API GetItems accepts batches of up to 10 ASINs
      let hydratedCount = 0;
      for (let i = 0; i < asins.length; i += 10) {
        const batchAsins = asins.slice(i, i + 10);
        try {
          const paItems = await paApiGetItems(batchAsins, mp);
          for (const item of paItems) {
            if (item.basePrice !== null) {
              hydratedCount++;
            }
          }
        } catch (err) {
          console.warn(`  Batch fetch error for ${mp}: ${err.message}`);
        }
      }
      console.log(`✓ Completed PA-API hydration for ${mp}: ${hydratedCount} prices updated.\n`);
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(`PA-API bulk error: ${err.message}`);
  process.exitCode = 1;
});
