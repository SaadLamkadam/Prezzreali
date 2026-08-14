import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import pg from 'pg';

const backendRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
dotenv.config({ path: resolve(backendRoot, '.env'), quiet: true });
dotenv.config({ path: resolve(backendRoot, '.env.cockroach.local'), quiet: true });

const { Pool } = pg;
const BATCH_SIZE = 1000;
const MARKETPLACES = ['DE', 'IT', 'FR', 'ES'];

async function main() {
  const pgUrl = process.env.TARGET_POSTGRES_URL || process.env.POSTGRES_URL || process.env.COCKROACH_DATABASE_URL;
  if (!pgUrl) throw new Error('Postgres connection URL is required');

  const pool = new Pool({ connectionString: pgUrl, max: 5 });

  try {
    console.log('====================================================');
    console.log('   BULK ENQUEUE UNHYDRATED PRODUCTS PIPELINE');
    console.log('====================================================\n');

    console.log('Fetching existing pending/in_progress job keys...');
    const existingJobsRes = await pool.query(
      "SELECT document->>'asin' AS asin, document->>'marketplace' AS marketplace FROM app_documents WHERE collection_name = 'refresh_jobs' AND document->>'status' IN ('pending', 'in_progress')"
    );
    const existingKeys = new Set(
      existingJobsRes.rows.map((r) => `${r.asin}:${r.marketplace}`)
    );
    console.log(`✓ Loaded ${existingKeys.size.toLocaleString()} active queued jobs.\n`);

    console.log('Fetching products requiring price hydration...');
    const productsRes = await pool.query(
      "SELECT document_id AS id, document->>'asin' AS asin, document->'discoveredIn' AS discovered_in FROM app_documents WHERE collection_name = 'products' AND (document->'prices' IS NULL OR jsonb_array_length(document->'prices') = 0 OR EXISTS (SELECT 1 FROM jsonb_array_elements(document->'prices') p WHERE p->'basePrice' IS NULL OR p->'basePrice' = 'null'::jsonb))"
    );

    console.log(`✓ Found ${productsRes.rows.length.toLocaleString()} products with missing prices.\n`);

    const now = new Date().toISOString();
    const newJobs = [];

    for (const row of productsRes.rows) {
      const asin = row.asin || row.id;
      let mps = MARKETPLACES;
      if (Array.isArray(row.discovered_in) && row.discovered_in.length > 0) {
        mps = row.discovered_in.filter((m) => MARKETPLACES.includes(m));
      }
      if (mps.length === 0) mps = MARKETPLACES;

      for (const mp of mps) {
        const key = `${asin}:${mp}`;
        if (existingKeys.has(key)) continue;

        existingKeys.add(key);
        newJobs.push({
          collection_name: 'refresh_jobs',
          document_id: `hydrate:${asin}:${mp}`,
          document: {
            _id: `hydrate:${asin}:${mp}`,
            type: 'hydrate',
            mode: 'auto',
            asin,
            marketplace: mp,
            priority: 80,
            reason: 'missing_price_backfill',
            status: 'pending',
            attempts: 0,
            retries: 0,
            createdAt: now,
            scheduledFor: now,
            error: null,
          },
        });
      }
    }

    console.log(`Total new hydration jobs to enqueue: ${newJobs.length.toLocaleString()}\n`);

    if (newJobs.length === 0) {
      console.log('✅ All missing price jobs are already enqueued in refresh_jobs!');
      return;
    }

    let inserted = 0;
    for (let i = 0; i < newJobs.length; i += BATCH_SIZE) {
      const batch = newJobs.slice(i, i + BATCH_SIZE);
      const valueTuples = [];
      const queryParams = [];

      batch.forEach((job, idx) => {
        const offset = idx * 3;
        valueTuples.push(`($${offset + 1}, $${offset + 2}, $${offset + 3}::JSONB)`);
        queryParams.push(job.collection_name, job.document_id, JSON.stringify(job.document));
      });

      const sql = `INSERT INTO app_documents (collection_name, document_id, document) VALUES ${valueTuples.join(', ')} ON CONFLICT (collection_name, document_id) DO UPDATE SET document = EXCLUDED.document, updated_at = now()`;
      await pool.query(sql, queryParams);

      inserted += batch.length;
      process.stdout.write(`  Enqueued ${inserted.toLocaleString()} / ${newJobs.length.toLocaleString()} jobs...\r`);
    }

    console.log(`\n\n✅ Successfully enqueued ${inserted.toLocaleString()} hydration jobs into Railway PostgreSQL!`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(`Enqueue error: ${err.message}`);
  process.exitCode = 1;
});
