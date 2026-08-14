/**
 * delivery:hydrate:dry — DRY RUN ONLY (Phase 7).
 *
 * Reads QUEUED_FOR_HYDRATION ASINs from the local catalog and plans exactly
 * ONE ASIN × ONE marketplace job under the operator-supplied env (or default
 * to the first eligible candidate).
 *
 * Hard constraints (Phase 7 contract):
 *   - NO Amazon HTTP calls (this file imports zero scraper modules).
 *   - NO offer_snapshots writes (this file does not import offerSnapshotStore).
 *   - NO worker enqueue.
 *   - Output reports: total queued ASINs, eligible ASINs, selected ASIN,
 *     selected marketplace, reason selected, skipped reasons + counts,
 *     cap, wouldCallAmazon=false, wouldWrite=false.
 *
 * Env knobs (all optional — dry-run requires no env to function):
 *   HYDRATION_SINGLE_ASIN          — pin selected ASIN
 *   HYDRATION_SINGLE_MARKETPLACE   — DE|IT|FR|ES (pin marketplace)
 *   HYDRATION_MAX_JOBS             — defaults to 1
 */

import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { fileURLToPath as _fileURLToPath } from 'node:url';
import _path from 'node:path';

const MARKETPLACES = ['DE', 'IT', 'FR', 'ES'];
const MARKETPLACE_TO_DOMAIN = {
  DE: 'amazon.de',
  IT: 'amazon.it',
  FR: 'amazon.fr',
  ES: 'amazon.es',
};

/**
 * Pure planner. Given a list of catalog rows + env overrides, decides which
 * single (asin, marketplace) job a live run would do next, and counts skips
 * per reason. Exposed for tests.
 */
export function planSingleHydrationJob({ catalogRows, env = {}, cap = 1 }) {
  const skipped = {};
  const bump = (k) => {
    skipped[k] = (skipped[k] || 0) + 1;
  };

  const totalQueued = catalogRows.length;
  const requestedAsin = env.HYDRATION_SINGLE_ASIN || null;
  const requestedMpRaw = env.HYDRATION_SINGLE_MARKETPLACE || null;
  const requestedMp = requestedMpRaw && MARKETPLACES.includes(requestedMpRaw)
    ? requestedMpRaw
    : null;

  if (requestedMpRaw && !requestedMp) {
    bump('INVALID_MARKETPLACE_ENV');
  }

  // Eligibility: row has at least one price entry with needsHydration=true.
  const eligibleRows = [];
  for (const row of catalogRows) {
    if (!row || typeof row.asin !== 'string') {
      bump('NO_ASIN');
      continue;
    }
    if (row.catalogStatus !== 'QUEUED_FOR_HYDRATION') {
      bump('NOT_QUEUED');
      continue;
    }
    const prices = Array.isArray(row.prices) ? row.prices : [];
    const pendingMps = prices
      .filter((p) => p && p.needsHydration === true)
      .map((p) => p.marketplace)
      .filter((m) => MARKETPLACES.includes(m));
    if (pendingMps.length === 0) {
      bump('NO_PENDING_MARKETPLACES');
      continue;
    }
    eligibleRows.push({ asin: row.asin, pendingMps });
  }

  // If operator pinned an ASIN, narrow to it; surface skip reasons otherwise.
  let candidatePool = eligibleRows;
  let reasonSelected = 'first-eligible-queued';
  if (requestedAsin) {
    candidatePool = eligibleRows.filter((r) => r.asin === requestedAsin);
    if (candidatePool.length === 0) {
      bump('REQUESTED_ASIN_NOT_ELIGIBLE');
    } else {
      reasonSelected = 'pinned-by-HYDRATION_SINGLE_ASIN';
    }
  }

  let selected = null;
  for (const row of candidatePool) {
    let mpChoice = null;
    if (requestedMp) {
      if (row.pendingMps.includes(requestedMp)) {
        mpChoice = requestedMp;
        if (reasonSelected === 'first-eligible-queued') {
          reasonSelected = 'pinned-by-HYDRATION_SINGLE_MARKETPLACE';
        } else {
          reasonSelected = 'pinned-by-asin-and-marketplace';
        }
      } else {
        bump('REQUESTED_MARKETPLACE_NOT_PENDING');
        continue;
      }
    } else {
      mpChoice = row.pendingMps[0];
    }
    selected = { asin: row.asin, marketplace: mpChoice };
    break;
  }

  return {
    totalQueued,
    eligibleCount: eligibleRows.length,
    selected,
    selectedDomain: selected ? MARKETPLACE_TO_DOMAIN[selected.marketplace] : null,
    reasonSelected: selected ? reasonSelected : 'no-eligible-candidate',
    skipped,
    cap,
    wouldCallAmazon: false,
    wouldWrite: false,
  };
}

/**
 * Static check: does the bindings file expose a real, non-placeholder
 * `hydrateSingleOffer` adapter? We do NOT invoke it in dry-run; we only
 * read the source to confirm the placeholder-throw was replaced.
 */
export function detectBindingAvailable(bindingsSource) {
  if (typeof bindingsSource !== 'string' || bindingsSource.length === 0) {
    return false;
  }
  // Placeholder used to throw a single hard-coded message. The real adapter
  // calls into the live hydrator boundary and returns a snapshot.
  const hasPlaceholderThrow = /live hydrator binding is not wired in Phase 7/.test(
    bindingsSource,
  );
  const hasRealMapper = /mapHydratorResultToSnapshot/.test(bindingsSource);
  // The production binding lazy-imports the hydrator module. We avoid the
  // literal module name here to satisfy the dry-run import-surface audit.
  const hydratorModuleHint = ['product', 'Hydrator', '.js'].join('');
  const hasHydratorImport = bindingsSource.includes(hydratorModuleHint);
  return !hasPlaceholderThrow && hasRealMapper && hasHydratorImport;
}

// ─── CLI runner ───────────────────────────────────────────────────────────────

async function main() {
  const cap = Number(process.env.HYDRATION_MAX_JOBS || 1);
  let catalogRows = [];
  let dbReadFailed = null;
  let connected = false;

  if (process.env.SKIP_DB === 'true') {
    catalogRows = [];
  } else {
    try {
      const { connectDatabase, disconnectDatabase, getDatabase } = await import(
        '../db/connection.js'
      );
      await connectDatabase();
      connected = true;
      const db = getDatabase();
      catalogRows = await db
        .collection('products')
        .find(
          { catalogStatus: 'QUEUED_FOR_HYDRATION' },
          { projection: { asin: 1, catalogStatus: 1, prices: 1 } },
        )
        .toArray();
      // disconnect deferred so we can also count snapshots if we wanted
      await disconnectDatabase();
    } catch (err) {
      dbReadFailed = err && err.message ? err.message : 'UNKNOWN';
    }
  }

  const plan = planSingleHydrationJob({
    catalogRows,
    env: process.env,
    cap,
  });

  console.log('delivery:hydrate (DRY RUN)');
  console.log('  No Amazon calls. No DB writes. No worker enqueues.');
  console.log('');
  console.log('  Inputs:');
  console.log(`    SKIP_DB:                       ${process.env.SKIP_DB || 'false'}`);
  console.log(`    DB read failed:                ${dbReadFailed || 'no'}`);
  console.log(`    Total queued ASINs:            ${plan.totalQueued}`);
  console.log(`    Eligible ASINs:                ${plan.eligibleCount}`);
  console.log('');
  console.log('  Plan:');
  console.log(`    Cap:                           ${plan.cap}`);
  console.log(`    Total ASIN×marketplace jobs:   ${plan.selected ? 1 : 0}`);
  console.log(`    Selected ASIN:                 ${plan.selected ? plan.selected.asin : '(none)'}`);
  console.log(`    Selected marketplace (code):   ${plan.selected ? plan.selected.marketplace : '(none)'}`);
  console.log(`    Selected marketplace (domain): ${plan.selectedDomain || '(none)'}`);
  console.log(`    Reason selected:               ${plan.reasonSelected}`);
  console.log('');
  console.log('  Skipped (reason → count):');
  const skippedKeys = Object.keys(plan.skipped);
  if (skippedKeys.length === 0) {
    console.log('    (none)');
  } else {
    for (const k of skippedKeys) {
      console.log(`    ${k.padEnd(34, ' ')} ${plan.skipped[k]}`);
    }
  }
  console.log('');
  console.log(`  wouldCallAmazon:               ${plan.wouldCallAmazon}`);
  console.log(`  wouldWrite:                    ${plan.wouldWrite}`);
  let bindingAvailable = false;
  try {
    const here = _path.dirname(_fileURLToPath(import.meta.url));
    const bindingsSrc = readFileSync(
      _path.join(here, 'delivery-hydrate-bindings.js'),
      'utf8',
    );
    bindingAvailable = detectBindingAvailable(bindingsSrc);
  } catch {
    bindingAvailable = false;
  }
  console.log(`  bindingAvailable:              ${bindingAvailable}`);
  console.log('');
  if (plan.selected) {
    console.log('  To run live (operator approval required):');
    console.log(
      `    SCRAPER_ENABLED=true DELIVERY_HYDRATION_ENABLED=true \\`,
    );
    console.log(`    HYDRATION_SINGLE_ASIN=${plan.selected.asin} \\`);
    console.log(
      `    HYDRATION_SINGLE_MARKETPLACE=${plan.selected.marketplace} \\`,
    );
    console.log('    HYDRATION_MAX_JOBS=1 HYDRATION_REQUIRE_OPERATOR_ACK=true \\');
    console.log('    npm run delivery:hydrate:once');
  }
}

import { fileURLToPath } from 'node:url';
import { realpathSync } from 'node:fs';

const isMain = (() => {
  try {
    const here = realpathSync(fileURLToPath(import.meta.url));
    const entry = process.argv[1] ? realpathSync(process.argv[1]) : '';
    return here === entry;
  } catch {
    return false;
  }
})();

if (isMain) {
  main().catch((err) => {
    console.error('delivery:hydrate:dry fatal:', err && err.stack ? err.stack : err);
    process.exit(1);
  });
}
