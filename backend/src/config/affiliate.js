/**
 * Single source of truth for Amazon Associates tags.
 *
 * Why this file exists: the production tag used to be hardcoded as the
 * fallback in four separate places, so anyone forking the repo would
 * silently earn commissions on our account. Worse, a missing env var in
 * production would *succeed* with the leaked tag instead of failing fast.
 *
 * Now:
 *   - Production refuses to boot without all 4 marketplace tags set in
 *     environment variables. Fail-fast at startup, not silent attribution
 *     leakage at runtime.
 *   - Development uses a placeholder so local hacking still produces a
 *     valid Amazon URL for visual testing — commissions go nowhere.
 *   - The placeholder is intentionally not a real tag, so a developer
 *     accidentally deploying with the dev value still doesn't earn for
 *     someone else's account.
 *
 * Read once at module load. Throws synchronously on misconfiguration so
 * the process never reaches `app.listen` with the wrong tag set.
 */

import { logger } from '../utils/logger.js';

const MARKETPLACES = ['DE', 'IT', 'FR', 'ES'];

const DEV_PLACEHOLDER = 'dev-placeholder-not-a-real-tag';

// Amazon Associates tag format: lowercase alphanumeric + hyphens, ending
// with a numeric suffix separated by a hyphen (e.g. "mt010203-21").
// A tag that doesn't match this pattern will still be used but an ALERT
// is logged so the operator can verify it in the Associates dashboard before
// discovering the funnel is broken from a drop in the commission reports.
const ASSOCIATES_TAG_FORMAT = /^[a-z0-9][a-z0-9-]*-\d+$/;

function envKeyFor(marketplace) {
  return `AMAZON_AFFILIATE_TAG_${marketplace}`;
}

function loadAffiliateTags() {
  const isProduction = process.env.NODE_ENV === 'production';
  const tags = {};
  const missing = [];

  for (const mp of MARKETPLACES) {
    const value = process.env[envKeyFor(mp)];
    if (value && value.trim().length > 0) {
      const tag = value.trim();
      tags[mp] = tag;
      if (!ASSOCIATES_TAG_FORMAT.test(tag)) {
        // Log at module load time so it appears in startup logs — this is the
        // earliest possible signal that the tag may be misconfigured.
        logger.warn(
          { marketplace: mp, tag, envKey: envKeyFor(mp) },
          `ALERT: affiliate tag for ${mp} has unexpected format — ` +
          `expected pattern: <alphanumeric>-<digits> (e.g. mt010203-21). ` +
          `Verify the tag is active in the Amazon Associates dashboard.`
        );
      }
    } else {
      missing.push(envKeyFor(mp));
    }
  }

  if (missing.length > 0) {
    if (isProduction) {
      // Refuse to start. Production with missing tags would either:
      //   a) earn nothing (broken affiliate funnel — silent revenue loss), or
      //   b) earn for someone else if a default leaks back in (worst case).
      // Both are unacceptable. Crash the process so the operator notices.
      const msg =
        `Refusing to start: missing affiliate tag env vars: ${missing.join(', ')}. ` +
        `Set these in your deployment environment.`;
      throw new Error(msg);
    }
    // In dev/test, log loudly but keep going so local development isn't
    // gated on per-developer Amazon Associates accounts.
    for (const mp of MARKETPLACES) {
      if (!tags[mp]) tags[mp] = DEV_PLACEHOLDER;
    }
    logger.warn(
      { missing, placeholder: DEV_PLACEHOLDER },
      'Affiliate tags missing — running with dev placeholder. Commissions go nowhere.'
    );
  }

  return Object.freeze(tags);
}

export const AFFILIATE_TAGS = loadAffiliateTags();

/** Convenience getter — returns the tag for a marketplace or null. */
export function getAffiliateTag(marketplace) {
  return AFFILIATE_TAGS[marketplace] || null;
}
