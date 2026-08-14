#!/usr/bin/env node
/**
 * Lighthouse CI gate — closes G15.
 *
 * Runs Lighthouse against the local Vite preview/dev server and exits
 * non-zero when any of the four required scores fall below threshold:
 *
 *   performance     >= 80
 *   accessibility   >= 90
 *   seo             >= 90
 *   best-practices  >= 80
 *
 * Usage:
 *   pnpm dev            # in another shell, must be serving http://localhost:3001
 *   pnpm lighthouse
 *
 * Or pass a target URL as the first arg:
 *   node scripts/lighthouse-ci.js https://preview.prezzreali.mt
 *
 * The script intentionally does NOT spawn its own server — keeps the
 * gate simple and lets CI/operators control the runtime under test.
 */

const TARGET_URL = process.argv[2] || process.env.LIGHTHOUSE_URL || 'http://localhost:3001';

const THRESHOLDS = {
  performance: 80,
  accessibility: 90,
  seo: 90,
  'best-practices': 80,
};

async function loadLighthouse() {
  try {
    const lighthouse = (await import('lighthouse')).default;
    const chromeLauncher = await import('chrome-launcher');
    return { lighthouse, chromeLauncher };
  } catch (err) {
    console.error('[lighthouse-ci] lighthouse + chrome-launcher are not installed.');
    console.error('[lighthouse-ci] Install with: pnpm add -D lighthouse chrome-launcher');
    console.error('[lighthouse-ci] Original error:', err.message);
    process.exit(2);
  }
}

async function main() {
  const { lighthouse, chromeLauncher } = await loadLighthouse();
  console.log(`[lighthouse-ci] running against ${TARGET_URL}`);

  const chrome = await chromeLauncher.launch({ chromeFlags: ['--headless'] });
  let runnerResult;
  try {
    runnerResult = await lighthouse(TARGET_URL, {
      port: chrome.port,
      output: 'json',
      logLevel: 'error',
      onlyCategories: Object.keys(THRESHOLDS),
    });
  } finally {
    await chrome.kill();
  }

  if (!runnerResult || !runnerResult.lhr) {
    console.error('[lighthouse-ci] no Lighthouse result returned');
    process.exit(2);
  }

  const categories = runnerResult.lhr.categories;
  const failures = [];

  console.log('\n[lighthouse-ci] scores:');
  for (const [key, minScore] of Object.entries(THRESHOLDS)) {
    const score = categories[key] ? Math.round(categories[key].score * 100) : 0;
    const status = score >= minScore ? 'PASS' : 'FAIL';
    console.log(`  ${key.padEnd(16)} ${String(score).padStart(3)} / ${minScore}  ${status}`);
    if (score < minScore) {
      failures.push({ key, score, minScore });
    }
  }

  if (failures.length > 0) {
    console.error('\n[lighthouse-ci] gate FAILED');
    for (const f of failures) {
      console.error(`  ${f.key}: ${f.score} < ${f.minScore}`);
    }
    process.exit(1);
  }

  console.log('\n[lighthouse-ci] gate PASSED');
  process.exit(0);
}

main().catch((err) => {
  console.error('[lighthouse-ci] unexpected error:', err);
  process.exit(2);
});
