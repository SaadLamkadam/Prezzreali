/**
 * First-run trigger — fans out the full catalog sweep via Vercel cron functions.
 *
 * Each invocation runs on a separate Vercel IP, bypassing Amazon rate limiting.
 * Runs all seed slices for all four marketplaces concurrently.
 *
 * Usage:
 *   VERCEL_URL=https://prezzreali.mt node src/scripts/first-run-vercel.js
 *   VERCEL_URL=https://prezzreali.mt node src/scripts/first-run-vercel.js --marketplace DE
 *
 * Set CRON_SECRET env var if the function requires auth.
 */

const VERCEL_URL = process.env.VERCEL_URL?.replace(/\/$/, '');
const CRON_SECRET = process.env.CRON_SECRET;
const SEEDS_PER_RUN = 15;

const SEED_COUNTS = { DE: 274, IT: 259, FR: 261, ES: 261 };

const targetArg = process.argv.find((a) => a.startsWith('--marketplace='));
const TARGET_MP = targetArg ? targetArg.split('=')[1].toUpperCase() : null;

if (!VERCEL_URL) {
  console.error('VERCEL_URL is required, e.g. https://prezzreali.mt');
  process.exit(1);
}

const marketplaces = TARGET_MP ? [TARGET_MP] : Object.keys(SEED_COUNTS);

const tasks = [];
for (const marketplace of marketplaces) {
  const totalSeeds = SEED_COUNTS[marketplace];
  for (let offset = 0; offset < totalSeeds; offset += SEEDS_PER_RUN) {
    tasks.push({ marketplace, offset });
  }
}

// Batch size limits concurrent MongoDB connections — Hobby Atlas caps at ~10-20.
const BATCH_SIZE = 8;
const BATCH_DELAY_MS = 2000;

console.log(`Triggering ${tasks.length} Vercel crawl invocations in batches of ${BATCH_SIZE} (${marketplaces.join(', ')})...`);

const fetchHeaders = { 'Content-Type': 'application/json' };
if (CRON_SECRET) fetchHeaders['Authorization'] = `Bearer ${CRON_SECRET}`;

async function callCrawl({ marketplace, offset }) {
  const url = `${VERCEL_URL}/api/cron/crawl?marketplace=${marketplace}&offset=${offset}`;
  const res = await fetch(url, { headers: fetchHeaders });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return { marketplace, offset, ...(await res.json()) };
}

const results = [];
for (let i = 0; i < tasks.length; i += BATCH_SIZE) {
  const batch = tasks.slice(i, i + BATCH_SIZE);
  const batchResults = await Promise.allSettled(batch.map(callCrawl));
  results.push(...batchResults);
  if (i + BATCH_SIZE < tasks.length) {
    await new Promise((r) => setTimeout(r, BATCH_DELAY_MS));
  }
}

let totalDiscovered = 0;
let totalUpserted = 0;
let failures = 0;

for (const r of results) {
  if (r.status === 'fulfilled') {
    totalDiscovered += r.value.discovered ?? 0;
    totalUpserted += r.value.upserted ?? 0;
    if (r.value.discovered > 0 || r.value.upserted > 0) {
      console.log(
        `  ${r.value.marketplace} offset=${r.value.offset} discovered=${r.value.discovered} upserted=${r.value.upserted}`
      );
    }
  } else {
    failures++;
    console.error(`  FAILED:`, r.reason?.message ?? r.reason);
  }
}

console.log(`\nDone. discovered=${totalDiscovered} upserted=${totalUpserted} failures=${failures}`);
