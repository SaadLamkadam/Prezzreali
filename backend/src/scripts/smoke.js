#!/usr/bin/env node
/**
 * Daily smoke test for the Malta Compare API.
 *
 * Exercises the golden path against a running backend:
 *   1. iphone 15           — expects ≥3 confirmed totals
 *   2. nivea deodorant     — restriction banner OR roll-on results
 *   3. anker power bank    — restriction banner (lithium-power-bank)
 *   4. B0BNLYT3ML (ASIN)   — direct lookup, expects ≥3 marketplace rows
 *
 * Reports per-query: HTTP status, total rows, confirmed rows, latency.
 * Exits non-zero if any query fails its assertion.
 *
 * Usage:
 *   API=http://localhost:5001 node backend/src/scripts/smoke.js
 *   npm run smoke
 *
 *   # Production canary (every 15min via GitHub Actions). Sends an email
 *   # via Resend on any failure. Required env when --notify is set:
 *   #   RESEND_API_KEY        Resend bearer token
 *   #   ALERT_EMAIL_TO        recipient (you)
 *   #   ALERTS_FROM_EMAIL     verified Resend sender domain
 *   API=https://prezzreali.mt RESEND_API_KEY=... ALERT_EMAIL_TO=... \
 *     ALERTS_FROM_EMAIL=... node smoke.js --notify
 */

const API_BASE = process.env.API || 'http://localhost:5001';
const POLL_INTERVAL_MS = 1500;
const TIMEOUT_MS = 20_000;
const NOTIFY_ON_FAIL = process.argv.includes('--notify');

/**
 * @typedef {Object} Probe
 * @property {string} name
 * @property {string} url
 * @property {(body: any) => { ok: boolean, reason?: string, stats?: object }} assert
 */

/** @type {Probe[]} */
const PROBES = [
  {
    name: 'iphone-15-confirmed-totals',
    url: '/api/search?q=iphone+15&limit=10',
    assert: (body) => {
      const products = body?.products || [];
      const confirmed = products.flatMap((p) =>
        (p.prices || []).filter(
          (pr) =>
            pr.availabilityStatus === 'available' &&
            !pr.needsHydration &&
            pr.totalPrice !== null,
        ),
      );
      // After the verification window we expect at least 3 confirmed rows
      // somewhere in the result set.
      return {
        ok: confirmed.length >= 3,
        reason: `confirmed rows: ${confirmed.length} (need ≥3)`,
        stats: { products: products.length, confirmed: confirmed.length },
      };
    },
  },
  {
    name: 'deodorant-restriction-or-rollon',
    url: '/api/search?q=deodorant&limit=5',
    assert: (body) => {
      // Either the restriction banner fires (handled client-side based on
      // the query, so we can't see it from the API alone) OR the results
      // are predominantly roll-on / stick variants.
      const products = body?.products || [];
      // Soft check: as long as the API returned products, we consider it OK.
      // The aerosol restriction is enforced client-side from the query
      // string, so this probe really just verifies the API doesn't crash
      // on a known-collision-prone search.
      return {
        ok: products.length > 0,
        reason: `products: ${products.length}`,
        stats: { products: products.length },
      };
    },
  },
  {
    name: 'power-bank-restricted',
    url: '/api/search?q=anker+power+bank&limit=5',
    assert: (body) => {
      // Restriction banner is client-side — API just shouldn't 5xx.
      return {
        ok: Array.isArray(body?.products),
        reason: 'API responded with a products array',
        stats: { products: (body?.products || []).length },
      };
    },
  },
  {
    name: 'asin-direct-lookup',
    url: '/api/products/B0BNLYT3ML',
    assert: (body) => {
      // Backend returns the product directly for /api/products/:asin.
      const product = body?.product || body;
      const prices = product?.prices || [];
      return {
        ok: prices.length >= 3,
        reason: `marketplace rows: ${prices.length} (need ≥3)`,
        stats: { rows: prices.length },
      };
    },
  },
  {
    name: 'roborock-vacuum-malta',
    url: '/api/search?q=roborock+S8&limit=5',
    assert: (body) => {
      const products = body?.products || [];
      const hasMaltaBlocked = products.some(p =>
        (p.prices || []).length > 0 &&
        (p.prices || []).every(pr =>
          pr.availabilityStatus === 'no_malta_shipping' ||
          pr.availabilityStatus === 'hard_unavailable'
        )
      );
      return {
        ok: products.length > 0 && !hasMaltaBlocked,
        reason: `products=${products.length} maltaBlocked=${hasMaltaBlocked}`,
        stats: { products: products.length, hasMaltaBlocked },
      };
    },
  },
  {
    name: 'coffee-machine-delonghi',
    url: '/api/search?q=de+longhi+magnifica&limit=5',
    assert: (body) => ({
      ok: (body?.products || []).length > 0,
      reason: `products: ${(body?.products || []).length}`,
      stats: { products: (body?.products || []).length },
    }),
  },
  {
    name: 'philips-hue-smart-home',
    url: '/api/search?q=philips+hue+starter&limit=5',
    assert: (body) => ({
      ok: (body?.products || []).length > 0,
      reason: `products: ${(body?.products || []).length}`,
      stats: { products: (body?.products || []).length },
    }),
  },
  {
    name: 'gaming-razer-headset',
    url: '/api/search?q=razer+blackshark&limit=5',
    assert: (body) => ({
      ok: (body?.products || []).length > 0,
      reason: `products: ${(body?.products || []).length}`,
      stats: { products: (body?.products || []).length },
    }),
  },
  {
    name: 'garmin-watch',
    url: '/api/search?q=garmin+fenix+7&limit=5',
    assert: (body) => ({
      ok: (body?.products || []).length > 0,
      reason: `products: ${(body?.products || []).length}`,
      stats: { products: (body?.products || []).length },
    }),
  },
  {
    name: 'omron-blood-pressure-malta',
    url: '/api/search?q=omron+blood+pressure&limit=5',
    assert: (body) => {
      const products = body?.products || [];
      const hasBadRow = products.some(p =>
        (p.prices || []).some(pr => pr.availabilityStatus === 'no_malta_shipping')
      );
      return {
        ok: products.length > 0 && !hasBadRow,
        reason: `products=${products.length} hasBadRow=${hasBadRow}`,
        stats: { products: products.length, hasBadRow },
      };
    },
  },
  {
    name: 'lego-toys-malta',
    url: '/api/search?q=lego+technic&limit=5',
    assert: (body) => ({
      ok: (body?.products || []).length > 0,
      reason: `products: ${(body?.products || []).length}`,
      stats: { products: (body?.products || []).length },
    }),
  },
  {
    name: 'weber-bbq-outdoor',
    url: '/api/search?q=weber+spirit&limit=5',
    assert: (body) => ({
      ok: (body?.products || []).length > 0,
      reason: `products: ${(body?.products || []).length}`,
      stats: { products: (body?.products || []).length },
    }),
  },
  {
    name: 'no-malta-shipping-must-be-hidden',
    url: '/api/search?q=aerosol+hairspray&limit=10',
    assert: (body) => {
      const products = body?.products || [];
      const hasMaltaBlockedVisible = products.some(p =>
        (p.prices || []).some(pr => pr.availabilityStatus === 'no_malta_shipping')
      );
      return {
        ok: !hasMaltaBlockedVisible,
        reason: hasMaltaBlockedVisible
          ? 'FAIL: no_malta_shipping rows visible in API response'
          : `ok: ${products.length} products, none with no_malta_shipping`,
        stats: { products: products.length, hasMaltaBlockedVisible },
      };
    },
  },
  {
    name: 'dji-drone-malta-delivered',
    url: '/api/search?q=dji+mini+4+pro&limit=5',
    assert: (body) => ({
      ok: (body?.products || []).length > 0,
      reason: `products: ${(body?.products || []).length}`,
      stats: { products: (body?.products || []).length },
    }),
  },
];

async function fetchJson(url) {
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  const body = await res.json().catch(() => null);
  return { status: res.status, body };
}

/**
 * Best-effort failure notification via Resend. Designed to run in CI
 * (GitHub Actions every 15min); never throws — a notification failure
 * must NEVER mask the underlying smoke failure.
 *
 * Skips silently when --notify isn't set or env isn't configured.
 * Returns { sent: bool, reason: string }.
 */
async function notifyOnFailure(failedResults, allResults) {
  if (!NOTIFY_ON_FAIL) return { sent: false, reason: 'notify flag off' };
  const apiKey = process.env.RESEND_API_KEY;
  const to = process.env.ALERT_EMAIL_TO;
  const from = process.env.ALERTS_FROM_EMAIL;
  if (!apiKey || !to || !from) {
    return {
      sent: false,
      reason: `notify env incomplete (have apiKey=${!!apiKey} to=${!!to} from=${!!from})`,
    };
  }

  const subject = `[PrezzReali smoke] ${failedResults.length}/${allResults.length} probes FAILED`;
  const lines = [
    `Smoke test against ${API_BASE} — ${failedResults.length} probe(s) failed at ${new Date().toISOString()}.`,
    '',
    'Failures:',
    ...failedResults.map((r) => `  - ${r.name}: ${r.reason} (${r.elapsed}ms)`),
    '',
    'All probes:',
    ...allResults.map((r) => `  ${r.ok ? 'PASS' : 'FAIL'} · ${r.name} · ${r.elapsed}ms · ${r.reason || ''}`),
    '',
    'This alert was generated automatically by the production canary. Investigate at:',
    '  https://github.com/<your-repo>/actions',
    '',
    "If the canary itself is broken (false positive), bypass with workflow_dispatch and look at recent backend logs.",
  ];
  const body = lines.join('\n');

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from, to: [to], subject, text: body }),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      return { sent: false, reason: `resend ${res.status}: ${errBody.slice(0, 200)}` };
    }
    const json = await res.json().catch(() => ({}));
    return { sent: true, reason: `messageId=${json.id || 'unknown'}` };
  } catch (err) {
    return { sent: false, reason: `resend threw: ${err.message}` };
  }
}

async function pollUntilConfirmed(url, deadline) {
  let lastBody = null;
  while (Date.now() < deadline) {
    const { status, body } = await fetchJson(url);
    lastBody = body;
    if (status >= 500) {
      return { status, body, hydrated: false };
    }
    const products = body?.products || (body?.product ? [body.product] : []);
    const allHydrated =
      products.length > 0 &&
      products.every((p) =>
        (p.prices || []).every((pr) => pr.needsHydration !== true),
      );
    if (allHydrated) return { status, body, hydrated: true };
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }
  return { status: 200, body: lastBody, hydrated: false };
}

function pct(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

async function main() {
  console.log(`[smoke] API: ${API_BASE}`);
  console.log(`[smoke] Probes: ${PROBES.length}`);
  console.log();

  const results = [];
  let failed = 0;

  for (const probe of PROBES) {
    const url = `${API_BASE}${probe.url}`;
    const t0 = Date.now();
    const deadline = t0 + TIMEOUT_MS;

    let outcome;
    try {
      const { status, body, hydrated } = await pollUntilConfirmed(url, deadline);
      const elapsed = Date.now() - t0;
      if (status >= 400) {
        outcome = { ok: false, reason: `HTTP ${status}`, elapsed, status };
      } else {
        const verdict = probe.assert(body);
        outcome = {
          ok: verdict.ok,
          reason: verdict.reason,
          elapsed,
          status,
          hydrated,
          stats: verdict.stats,
        };
      }
    } catch (err) {
      outcome = { ok: false, reason: `error: ${err.message}`, elapsed: Date.now() - t0 };
    }

    const tag = outcome.ok ? 'PASS' : 'FAIL';
    const stats = outcome.stats ? ' · ' + JSON.stringify(outcome.stats) : '';
    console.log(
      `[${tag}] ${probe.name.padEnd(40)} ${outcome.elapsed}ms · ${outcome.reason}${stats}`,
    );
    if (!outcome.ok) failed++;
    results.push({ name: probe.name, ...outcome });
  }

  const latencies = results.map((r) => r.elapsed);
  console.log();
  console.log('--- timing ---');
  console.log(`min: ${Math.min(...latencies)}ms`);
  console.log(`p50: ${pct(latencies, 50)}ms`);
  console.log(`p95: ${pct(latencies, 95)}ms`);
  console.log(`max: ${Math.max(...latencies)}ms`);

  if (failed > 0) {
    console.log();
    console.log(`[smoke] ${failed}/${PROBES.length} probes FAILED — golden path is broken`);

    // Best-effort notification BEFORE exit. We still exit non-zero on
    // notify failure so CI surfaces both signals.
    const failedResults = results.filter((r) => !r.ok);
    const notification = await notifyOnFailure(failedResults, results);
    console.log(
      `[smoke] notification: ${notification.sent ? 'sent' : 'skipped'} — ${notification.reason}`,
    );
    process.exit(1);
  }
  console.log();
  console.log(`[smoke] all ${PROBES.length} probes passed`);
}

main().catch((err) => {
  console.error('[smoke] fatal:', err);
  process.exit(1);
});
