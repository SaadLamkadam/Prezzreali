import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import pg from 'pg';

const backendRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
dotenv.config({ path: resolve(backendRoot, '.env'), quiet: true });
dotenv.config({ path: resolve(backendRoot, '.env.cockroach.local'), quiet: true });

const { Pool } = pg;

async function main() {
  const pgUrl = process.env.TARGET_POSTGRES_URL || process.env.POSTGRES_URL || process.env.COCKROACH_DATABASE_URL;
  if (!pgUrl) throw new Error('Postgres connection URL is required');

  const pool = new Pool({ connectionString: pgUrl, max: 5 });

  try {
    console.log('Querying products from database...');
    
    // SQL count queries directly on JSONB document field in app_documents
    const totalRes = await pool.query(
      "SELECT count(*) FROM app_documents WHERE collection_name = 'products'"
    );
    const totalProducts = Number(totalRes.rows[0].count);

    const emptyPricesRes = await pool.query(
      "SELECT count(*) FROM app_documents WHERE collection_name = 'products' AND (document->'prices' IS NULL OR jsonb_array_length(document->'prices') = 0)"
    );
    const emptyPricesCount = Number(emptyPricesRes.rows[0].count);

    const missingBasePriceRes = await pool.query(
      "SELECT count(*) FROM app_documents WHERE collection_name = 'products' AND EXISTS (SELECT 1 FROM jsonb_array_elements(document->'prices') p WHERE p->'basePrice' IS NULL OR p->'basePrice' = 'null'::jsonb)"
    );
    const missingBasePriceCount = Number(missingBasePriceRes.rows[0].count);

    const pendingRefreshJobsRes = await pool.query(
      "SELECT count(*) FROM app_documents WHERE collection_name = 'refresh_jobs' AND document->>'status' = 'pending'"
    );
    const pendingRefreshJobs = Number(pendingRefreshJobsRes.rows[0].count);

    console.log('\n====================================================');
    console.log('   PRODUCT PRICE FRESHNESS DIAGNOSTIC AUDIT');
    console.log('====================================================');
    console.log(`Total Catalog Products        : ${totalProducts.toLocaleString()}`);
    console.log(`Products with 0 Price Rows   : ${emptyPricesCount.toLocaleString()} (${((emptyPricesCount / totalProducts) * 100).toFixed(1)}%)`);
    console.log(`Products with Missing BasePrice: ${missingBasePriceCount.toLocaleString()} (${((missingBasePriceCount / totalProducts) * 100).toFixed(1)}%)`);
    console.log(`Pending Queue Jobs in refresh_jobs: ${pendingRefreshJobs.toLocaleString()}`);
    console.log('====================================================\n');
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(`Audit error: ${err.message}`);
  process.exitCode = 1;
});
