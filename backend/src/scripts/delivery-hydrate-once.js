/**
 * delivery:hydrate:once — controlled single-ASIN × single-marketplace LIVE
 * hydration entry point (Phase 7 scaffold).
 *
 * INV-HYDRATION-001 — live Amazon hydration must require:
 *   - explicit operator command (this CLI is the only entry)
 *   - explicit env enablement
 *   - explicit ASIN
 *   - explicit marketplace
 *   - max job cap
 *   - fail-closed when any flag is missing
 *
 * Required env (ALL must be set, exact values):
 *   SCRAPER_ENABLED=true
 *   DELIVERY_HYDRATION_ENABLED=true
 *   HYDRATION_SINGLE_ASIN=<10-char ASIN>
 *   HYDRATION_SINGLE_MARKETPLACE=DE|IT|FR|ES
 *   HYDRATION_MAX_JOBS=1
 *   HYDRATION_REQUIRE_OPERATOR_ACK=true
 *
 * When ANY required flag is missing or invalid:
 *   - exit code 2
 *   - no Amazon HTTP call
 *   - no offer_snapshots write
 *   - clear error message naming the missing flag
 *
 * When all flags are present, the script:
 *   1. resolves a hydrator boundary (live by default; injectable for tests)
 *   2. invokes the hydrator for exactly one (asin, marketplace)
 *   3. writes the result via writeOfferSnapshotAttempt
 *   4. exits — no loop, no enqueue
 *
 * The store layer (offerSnapshotStore.js) preserves prior lastConfirmed on
 * non-confirmable confidences; the hydrator passes through whatever
 * confidence the parser determined (PARSER_FAILED, SHIPPING_NOT_STATED,
 * DELIVERY_NOT_AVAILABLE_TO_MALTA, CAPTCHA_OR_BLOCKED, CONFIRMED_TOTAL, etc).
 */

import 'dotenv/config';

const ASIN_REGEX = /^[A-Z0-9]{10}$/;
const VALID_MP_CODES = ['DE', 'IT', 'FR', 'ES'];
const MP_CODE_TO_DOMAIN = {
  DE: 'amazon.de',
  IT: 'amazon.it',
  FR: 'amazon.fr',
  ES: 'amazon.es',
};

/**
 * Pure validation. Returns { ok, error } — does not call Amazon, does not
 * touch the DB, does not import any scraper module.
 */
export function validateHydrateOnceEnv(env) {
  const missing = [];
  if (env.SCRAPER_ENABLED !== 'true') missing.push('SCRAPER_ENABLED=true');
  if (env.DELIVERY_HYDRATION_ENABLED !== 'true') {
    missing.push('DELIVERY_HYDRATION_ENABLED=true');
  }
  if (!env.HYDRATION_SINGLE_ASIN) {
    missing.push('HYDRATION_SINGLE_ASIN=<asin>');
  } else if (!ASIN_REGEX.test(env.HYDRATION_SINGLE_ASIN)) {
    return { ok: false, error: `HYDRATION_SINGLE_ASIN invalid: ${env.HYDRATION_SINGLE_ASIN}` };
  }
  if (!env.HYDRATION_SINGLE_MARKETPLACE) {
    missing.push('HYDRATION_SINGLE_MARKETPLACE=<DE|IT|FR|ES>');
  } else if (!VALID_MP_CODES.includes(env.HYDRATION_SINGLE_MARKETPLACE)) {
    return {
      ok: false,
      error: `HYDRATION_SINGLE_MARKETPLACE invalid: ${env.HYDRATION_SINGLE_MARKETPLACE}`,
    };
  }
  if (env.HYDRATION_MAX_JOBS !== '1') {
    missing.push('HYDRATION_MAX_JOBS=1');
  }
  if (env.HYDRATION_REQUIRE_OPERATOR_ACK !== 'true') {
    missing.push('HYDRATION_REQUIRE_OPERATOR_ACK=true');
  }
  if (missing.length > 0) {
    return { ok: false, error: `Missing/invalid env flags: ${missing.join(', ')}` };
  }
  return {
    ok: true,
    asin: env.HYDRATION_SINGLE_ASIN,
    marketplaceCode: env.HYDRATION_SINGLE_MARKETPLACE,
    marketplaceDomain: MP_CODE_TO_DOMAIN[env.HYDRATION_SINGLE_MARKETPLACE],
  };
}

/**
 * Live hydration core. Pure on (env, deps): both the hydrator and the
 * snapshot writer are injected so tests can mock the scraper boundary
 * without touching Amazon or a real DB.
 *
 * @param {Object} opts
 * @param {Object} opts.env
 * @param {Object} opts.db                   — mongo db handle
 * @param {Function} opts.hydrate            — async ({asin, marketplaceDomain}) => snapshot
 * @param {Function} opts.writeAttempt       — async (db, snapshot) => persisted row
 * @returns {Promise<{written, validated}>}
 */
export async function runHydrateOnce({ env, db, hydrate, writeAttempt }) {
  const validated = validateHydrateOnceEnv(env);
  if (!validated.ok) {
    const err = new Error(validated.error);
    err.code = 'ENV_VALIDATION_FAILED';
    throw err;
  }
  if (!db) throw new Error('runHydrateOnce: db required');
  if (typeof hydrate !== 'function') throw new Error('runHydrateOnce: hydrate fn required');
  if (typeof writeAttempt !== 'function') {
    throw new Error('runHydrateOnce: writeAttempt fn required');
  }

  const snapshot = await hydrate({
    asin: validated.asin,
    marketplace: validated.marketplaceCode,
    marketplaceDomain: validated.marketplaceDomain,
    marketplaceCode: validated.marketplaceCode,
    destinationCountry: 'MT',
    operatorRunId: env.HYDRATION_OPERATOR_RUN_ID || null,
    dryRun: false,
  });
  if (!snapshot || typeof snapshot !== 'object') {
    throw new Error('hydrator returned no snapshot');
  }
  const written = await writeAttempt(db, snapshot);
  return { written, validated };
}

// ─── CLI runner ───────────────────────────────────────────────────────────────

async function main() {
  const validated = validateHydrateOnceEnv(process.env);
  if (!validated.ok) {
    console.error('delivery:hydrate:once REFUSED — fail-closed.');
    console.error(`  ${validated.error}`);
    console.error('  No Amazon call. No DB write.');
    process.exit(2);
  }

  // Defer all heavy imports until AFTER validation passes. Even import-time
  // module side effects of the scraper layer are off the table on a
  // fail-closed exit.
  const { connectDatabase, disconnectDatabase, getDatabase } = await import(
    '../db/connection.js'
  );
  const { writeOfferSnapshotAttempt } = await import(
    '../services/offerSnapshotStore.js'
  );
  // The live hydrator boundary. The wiring file is intentionally tiny so
  // tests can keep this module untouched and inject a mock at runHydrateOnce.
  const { hydrateSingleOffer } = await import(
    './delivery-hydrate-bindings.js'
  );

  await connectDatabase();
  try {
    const result = await runHydrateOnce({
      env: process.env,
      db: getDatabase(),
      hydrate: hydrateSingleOffer,
      writeAttempt: writeOfferSnapshotAttempt,
    });
    console.log('delivery:hydrate:once OK');
    console.log(`  asin:                ${result.validated.asin}`);
    console.log(`  marketplace:         ${result.validated.marketplaceDomain}`);
    console.log(`  confidence:          ${result.written.confidence}`);
    console.log(`  failureReason:       ${result.written.failureReason ?? '(none)'}`);
    console.log(`  isLastConfirmed:     ${result.written.isLastConfirmed}`);
    console.log(`  isLatestAttempt:     ${result.written.isLatestAttempt}`);
    console.log(`  scrapeAttemptId:     ${result.written.scrapeAttemptId}`);
  } finally {
    try {
      await disconnectDatabase();
    } catch {
      /* ignore */
    }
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
    if (err && err.code === 'ENV_VALIDATION_FAILED') {
      console.error(err.message);
      process.exit(2);
    }
    console.error('delivery:hydrate:once fatal:', err && err.stack ? err.stack : err);
    process.exit(1);
  });
}
