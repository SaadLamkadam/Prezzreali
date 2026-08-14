/**
 * One-shot backfill: re-run cleanTitle() over every products.canonicalTitle
 * already in the database. Catches the marketplace-language brand attribution
 * leak ("PlayStation 5 Consolevon Playstation" → "PlayStation 5 Console")
 * for documents that were scraped before titleCleaner v2 shipped.
 *
 * Safety contract:
 *   - Requires --force on every run. Default behaviour is to refuse.
 *   - --dry-run prints the planned diff without writing.
 *   - When the URI is Atlas / mongodb+srv, requires --i-mean-it in addition
 *     to --force, so a misplaced flag cannot mutate production from muscle
 *     memory.
 *   - Batches updates with bulkWrite (size 500) to avoid one-doc-per-roundtrip.
 *   - Reads only { _id, canonicalTitle } to keep memory flat for large catalogs.
 *
 * Usage:
 *   Dry run (local):
 *     MONGODB_URI=mongodb://localhost:27017 MONGODB_DB=prezzreali \
 *       node src/scripts/backfill-titles.js --force --dry-run
 *
 *   Live against Atlas (production):
 *     MONGODB_URI='mongodb+srv://...' MONGODB_DB=prezzreali \
 *       node src/scripts/backfill-titles.js --force --i-mean-it
 */

import { connectDatabase, getDatabase, disconnectDatabase } from '../db/connection.js';
import { cleanTitle } from '../services/titleCleaner.js';

const FORCE = process.argv.includes('--force');
const DRY_RUN = process.argv.includes('--dry-run');
const I_MEAN_IT = process.argv.includes('--i-mean-it');
const VERBOSE = process.argv.includes('--verbose');

const BATCH_SIZE = 500;
const SAMPLE_DIFF_LIMIT = 25;

function fail(msg, code = 1) {
  console.error(`[backfill-titles] ${msg}`);
  process.exit(code);
}

function isAtlasUri(uri) {
  if (typeof uri !== 'string') return false;
  return uri.startsWith('mongodb+srv://') || /\batlas\b/i.test(uri);
}

async function main() {
  if (!FORCE) {
    fail(
      'Refusing to run without --force.\n' +
      '  Dry run:  node src/scripts/backfill-titles.js --force --dry-run\n' +
      '  Live:     node src/scripts/backfill-titles.js --force\n' +
      '  Atlas:    node src/scripts/backfill-titles.js --force --i-mean-it'
    );
  }

  const uri = process.env.MONGODB_URI;
  if (!uri) fail('MONGODB_URI is not set.');

  if (isAtlasUri(uri) && !I_MEAN_IT) {
    fail(
      'Atlas/SRV URI detected. Pass --i-mean-it in addition to --force to mutate ' +
      'a remote/production database.'
    );
  }

  if (DRY_RUN) {
    console.log('[backfill-titles] DRY RUN — no writes will be performed.');
  }
  console.log(`[backfill-titles] target: ${uri.replace(/:[^@/]*@/, ':***@')}`);
  console.log(`[backfill-titles] db:     ${process.env.MONGODB_DB || '(default in URI)'}`);

  await connectDatabase();
  const db = getDatabase();

  const cursor = db.collection('products').find(
    {},
    { projection: { _id: 1, canonicalTitle: 1 } }
  );

  let scanned = 0;
  let changed = 0;
  let unchanged = 0;
  let skippedEmpty = 0;
  let pending = [];
  const samples = [];

  for await (const doc of cursor) {
    scanned += 1;
    const original = doc.canonicalTitle;
    if (typeof original !== 'string' || original.length === 0) {
      skippedEmpty += 1;
      continue;
    }

    const cleaned = cleanTitle(original);
    if (cleaned === original) {
      unchanged += 1;
      continue;
    }

    changed += 1;
    if (samples.length < SAMPLE_DIFF_LIMIT) {
      samples.push({ _id: doc._id, before: original, after: cleaned });
    }
    if (VERBOSE) {
      console.log(`  ${doc._id}: '${original}' → '${cleaned}'`);
    }

    if (!DRY_RUN) {
      pending.push({
        updateOne: {
          filter: { _id: doc._id },
          update: { $set: { canonicalTitle: cleaned } },
        },
      });
      if (pending.length >= BATCH_SIZE) {
        await db.collection('products').bulkWrite(pending, { ordered: false });
        pending = [];
      }
    }
  }

  if (!DRY_RUN && pending.length > 0) {
    await db.collection('products').bulkWrite(pending, { ordered: false });
  }

  console.log('\n[backfill-titles] summary');
  console.log(`  scanned:        ${scanned}`);
  console.log(`  would-change:   ${changed}${DRY_RUN ? '' : '  (written)'}`);
  console.log(`  unchanged:      ${unchanged}`);
  console.log(`  skipped (empty): ${skippedEmpty}`);

  if (samples.length > 0) {
    console.log(`\n[backfill-titles] first ${samples.length} diffs:`);
    for (const s of samples) {
      console.log(`  ${s._id}`);
      console.log(`    -  ${s.before}`);
      console.log(`    +  ${s.after}`);
    }
  }

  await disconnectDatabase();
  console.log('\n[backfill-titles] done.');
}

main().catch(async (err) => {
  console.error('[backfill-titles] failed:', err?.message || err);
  try { await disconnectDatabase(); } catch { /* ignore */ }
  process.exit(1);
});
