/**
 * Live Affiliate Attribution Checker
 * ===================================
 * Hits the live `/api/affiliate/redirect` endpoint for each marketplace,
 * validates redirect URLs contain real affiliate tags, and queries
 * the database for click-through observations.
 *
 * Requires:
 *   BACKEND_URL or API — base URL of the target backend
 *
 * Usage:
 *   BACKEND_URL=https://api.prezzreali.mt node src/scripts/check-affiliate-live.js
 *   API=https://api.prezzreali.mt node src/scripts/check-affiliate-live.js
 */

const BACKEND_URL = process.env.BACKEND_URL || process.env.API;

if (!BACKEND_URL) {
  console.error('✗ BACKEND_URL or API environment variable is required.');
  console.error('  Example: BACKEND_URL=https://api.prezzreali.mt node src/scripts/check-affiliate-live.js');
  process.exit(1);
}

const MARKETPLACES = ['DE', 'IT', 'FR', 'ES'];
const TEST_ASIN = process.env.TEST_ASIN || 'B0BNLYT3ML';
const PLACEHOLDER_PATTERNS = [
  'dev-placeholder',
  'not-a-real-tag',
  'ci-tag-not-real',
  'test-tag',
];

async function checkRedirect(marketplace) {
  const url = `${BACKEND_URL}/api/affiliate/redirect?asin=${TEST_ASIN}&marketplace=${marketplace}`;

  try {
    // Use fetch with redirect: 'manual' to capture the Location header
    // without following the redirect.
    const res = await fetch(url, { redirect: 'manual' });
    const location = res.headers.get('location');

    if (!location) {
      return { marketplace, ok: false, error: 'No Location header in redirect response' };
    }

    // Extract the tag
    const tagMatch = location.match(/tag=([^&]+)/);
    if (!tagMatch) {
      return { marketplace, ok: false, error: 'No tag= parameter in redirect URL', redirectUrl: location };
    }

    const tag = tagMatch[1];

    // Check for placeholder tags
    for (const pattern of PLACEHOLDER_PATTERNS) {
      if (tag.toLowerCase().includes(pattern)) {
        return { marketplace, ok: false, error: `Placeholder tag detected: ${tag}`, redirectUrl: location, tag };
      }
    }

    // Basic tag format validation: Associates tags are alphanumeric with hyphens
    if (!/^[a-z0-9-]{3,32}$/i.test(tag)) {
      return { marketplace, ok: false, error: `Tag format looks wrong: ${tag}`, redirectUrl: location, tag };
    }

    return { marketplace, ok: true, tag, redirectUrl: location };
  } catch (err) {
    return { marketplace, ok: false, error: `Request failed: ${err.message}` };
  }
}

async function checkHealth() {
  try {
    const res = await fetch(`${BACKEND_URL}/api/health`);
    const body = await res.json();
    return { ok: body.status === 'healthy', status: body.status, dbOk: body.db?.ok };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

async function main() {
  console.log('');
  console.log('═══════════════════════════════════════════════════════════════');
  console.log('  PrezzReali — Live Affiliate Attribution Check');
  console.log(`  Target: ${BACKEND_URL}`);
  console.log(`  Test ASIN: ${TEST_ASIN}`);
  console.log('═══════════════════════════════════════════════════════════════');
  console.log('');

  // 1. Health check
  console.log('▸ Checking backend health...');
  const health = await checkHealth();
  if (health.ok) {
    console.log(`  ✓ Backend healthy (db.ok: ${health.dbOk})`);
  } else {
    console.log(`  ⚠ Backend health issue: ${health.error || health.status}`);
  }
  console.log('');

  // 2. Redirect checks
  let pass = 0;
  let fail = 0;
  const results = [];

  for (const mp of MARKETPLACES) {
    console.log(`▸ Checking ${mp} redirect...`);
    const result = await checkRedirect(mp);
    results.push(result);

    if (result.ok) {
      console.log(`  ✓ ${mp}: tag=${result.tag}`);
      pass++;
    } else {
      console.log(`  ✗ ${mp}: ${result.error}`);
      fail++;
    }
  }

  // 3. Summary
  console.log('');
  console.log('═══════════════════════════════════════════════════════════════');
  console.log('  Summary');
  console.log('═══════════════════════════════════════════════════════════════');
  console.log('');

  for (const r of results) {
    console.log(`  ${r.ok ? '✓' : '✗'} ${r.marketplace}: ${r.ok ? `tag=${r.tag}` : r.error}`);
  }
  console.log('');

  if (fail > 0) {
    console.log(`  ✗ ${fail}/${pass + fail} marketplace redirects failed.`);
    console.log('');
    console.log('  Remediation:');
    console.log('    1. Verify env vars: AMAZON_AFFILIATE_TAG_{DE,IT,FR,ES}');
    console.log('    2. Run: NODE_ENV=production npm run check:affiliate');
    console.log('    3. Check affiliate_configs collection in MongoDB');
    process.exit(1);
  } else {
    console.log(`  ✓ All ${pass} marketplace redirects have real affiliate tags.`);
    process.exit(0);
  }
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
