/**
 * catalog:bootstrap:dry — DRY RUN ONLY.
 *
 * Reports what a real catalog bootstrap would do based on local inputs only:
 *   - CATALOG_SEEDS         (URL seeds for future crawls — informational here)
 *   - CATALOG_SEED_ASINS    (ASIN seeds — what catalog:bootstrap actually inserts)
 *
 * Forbidden by Phase 5 contract:
 *   - any Amazon HTTP request
 *   - any DB write
 *   - any worker enqueue
 *
 * Output mirrors the persistence-section keys printed by catalog:bootstrap so
 * an operator can compare planned vs. observed counts.
 */

import 'dotenv/config';
import { CATALOG_SEEDS } from '../config/catalogSeeds.js';
import {
  CATALOG_SEED_ASINS,
  CATALOG_MARKETPLACES,
  ASIN_REGEX,
} from '../config/catalogAsinSeeds.js';

function summarizeUrls() {
  const marketplaces = Object.keys(CATALOG_SEEDS);
  const perMarketplace = {};
  const allUrls = [];
  for (const mp of marketplaces) {
    const seeds = CATALOG_SEEDS[mp] || [];
    perMarketplace[mp] = seeds.length;
    for (const s of seeds) allUrls.push(`${mp}:${s}`);
  }
  const dedupedAll = new Set(allUrls);
  return {
    marketplaces,
    perMarketplace,
    totalSeedEntries: allUrls.length,
    dedupedSeedEntries: dedupedAll.size,
    duplicates: allUrls.length - dedupedAll.size,
  };
}

function summarizeAsins() {
  const seen = new Set();
  let invalid = 0;
  let duplicates = 0;
  let valid = 0;
  for (const a of CATALOG_SEED_ASINS) {
    if (!ASIN_REGEX.test(a)) { invalid++; continue; }
    if (seen.has(a)) { duplicates++; continue; }
    seen.add(a);
    valid++;
  }
  return {
    totalAsinSeeds: CATALOG_SEED_ASINS.length,
    validAsinSeeds: valid,
    invalidAsinSeeds: invalid,
    duplicateAsinSeeds: duplicates,
    plannedStubRows: valid * CATALOG_MARKETPLACES.length,
  };
}

const urls = summarizeUrls();
const asins = summarizeAsins();

console.log('catalog:bootstrap (DRY RUN)');
console.log('  No Amazon calls. No DB writes. No worker enqueues.');
console.log('');
console.log('  URL seeds (future crawl input):');
console.log('    Marketplaces:        ', urls.marketplaces.join(', '));
console.log('    Total seed URLs:     ', urls.totalSeedEntries);
console.log('    Deduped seed URLs:   ', urls.dedupedSeedEntries);
console.log('    Duplicate seed rows: ', urls.duplicates);
console.log('    Per-marketplace counts:');
for (const mp of urls.marketplaces) {
  console.log(`      ${mp}: ${urls.perMarketplace[mp]}`);
}
console.log('');
console.log('  ASIN seeds (catalog:bootstrap input):');
console.log(`    Total ASIN seeds:        ${asins.totalAsinSeeds}`);
console.log(`    Valid ASIN seeds:        ${asins.validAsinSeeds}`);
console.log(`    Invalid ASIN seeds:      ${asins.invalidAsinSeeds}`);
console.log(`    Duplicate ASIN seeds:    ${asins.duplicateAsinSeeds}`);
console.log(`    Planned stub price rows: ${asins.plannedStubRows}  (validAsins × ${CATALOG_MARKETPLACES.length} marketplaces)`);
console.log('');
console.log('  Amazon calls planned:    0');
console.log('  DB writes in dry-run:    0');
console.log('');
console.log('  To persist, run: npm run catalog:bootstrap');
console.log('  This is local-only persistence. No scrape, no hydration.');
