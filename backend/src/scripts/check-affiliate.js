/**
 * Pre-deploy verifier for Amazon Associates affiliate tags.
 *
 * P0 from session 2026-04-30: in production, a missing or placeholder
 * tag means revenue silently goes to nobody (or, worse, to the wrong
 * account if a fallback leaks). The runtime config in
 * `src/config/affiliate.js` already throws on missing tags in prod —
 * this script lets you verify *before* `npm start` what would happen.
 *
 * Usage:
 *   npm run check:affiliate                # auto-detects NODE_ENV
 *   NODE_ENV=production npm run check:affiliate
 *
 * Exits non-zero if any production check fails. In dev/test it always
 * exits zero but prints clear diagnostics so a developer can see what
 * tag is in effect without grepping the env.
 */

import 'dotenv/config';

const MARKETPLACES = ['DE', 'IT', 'FR', 'ES'];
const PLACEHOLDER_TOKEN = 'dev-placeholder';
const EXPECTED_PROD_TAG_PATTERN = /^[a-z0-9-]{3,32}$/i;

const isTty = process.stdout.isTTY === true;
const RED = isTty ? '\x1b[31m' : '';
const GREEN = isTty ? '\x1b[32m' : '';
const YELLOW = isTty ? '\x1b[33m' : '';
const DIM = isTty ? '\x1b[2m' : '';
const RESET = isTty ? '\x1b[0m' : '';

function maskTag(tag) {
  // Show first 3 + last 2 chars only. Real tags like `mt010203-21` are
  // public — they appear in every outbound URL — but we still mask in
  // case logs end up somewhere unintended.
  if (!tag) return '(missing)';
  if (tag.length <= 5) return tag;
  return tag.slice(0, 3) + '…' + tag.slice(-2);
}

function classify(tag) {
  if (!tag) return { status: 'missing', detail: 'env var unset or empty' };
  if (tag.includes(PLACEHOLDER_TOKEN)) return { status: 'placeholder', detail: 'dev fallback in use' };
  if (!EXPECTED_PROD_TAG_PATTERN.test(tag)) {
    return { status: 'malformed', detail: `does not match Associates tag pattern (got "${tag}")` };
  }
  return { status: 'ok', detail: '' };
}

async function main() {
  const env = process.env.NODE_ENV || 'development';
  const isProd = env === 'production';
  // STRICT_AFFILIATE_CHECK=true: fail on placeholder/missing even in dev/test.
  // Use this in CI to ensure placeholder tokens never appear in CI env vars —
  // catching accidental tag leakage before it reaches the production path.
  const strict = process.env.STRICT_AFFILIATE_CHECK === 'true';
  const failsOnBad = isProd || strict;

  console.log(`Checking affiliate tags (NODE_ENV=${env}${strict ? ', strict=true' : ''})\n`);

  let hardFails = 0;
  let warns = 0;
  for (const mp of MARKETPLACES) {
    const tag = process.env[`AMAZON_AFFILIATE_TAG_${mp}`] || '';
    const { status, detail } = classify(tag);
    const masked = maskTag(tag);
    if (status === 'ok') {
      console.log(`${GREEN}OK${RESET}    ${mp}  ${masked}`);
    } else if (status === 'missing' || status === 'malformed') {
      if (failsOnBad) {
        console.log(`${RED}FAIL${RESET}  ${mp}  ${masked}  ${DIM}${detail}${RESET}`);
        hardFails++;
      } else {
        console.log(`${YELLOW}WARN${RESET}  ${mp}  ${masked}  ${DIM}${detail} (dev — config will substitute placeholder at runtime)${RESET}`);
        warns++;
      }
    } else if (status === 'placeholder') {
      if (failsOnBad) {
        console.log(`${RED}FAIL${RESET}  ${mp}  ${masked}  ${DIM}placeholder must not reach production — revenue would go to nobody${RESET}`);
        hardFails++;
      } else {
        console.log(`${YELLOW}WARN${RESET}  ${mp}  ${masked}  ${DIM}${detail}${RESET}`);
        warns++;
      }
    }
  }

  console.log();
  if (hardFails > 0) {
    console.log(`${RED}${hardFails} marketplace tag(s) would block a production start.${RESET}`);
    console.log('Set the env vars on the deploy host: AMAZON_AFFILIATE_TAG_DE/IT/FR/ES');
    process.exit(1);
  }
  if (warns > 0) {
    console.log(`${YELLOW}${warns} marketplace tag(s) using placeholder/missing — fine for dev, blocks prod.${RESET}`);
  } else {
    console.log(`${GREEN}All 4 marketplace tags look valid.${RESET}`);
  }
  process.exit(0);
}

main().catch((err) => {
  console.error('Affiliate checker crashed:', err);
  process.exit(2);
});
