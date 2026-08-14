#!/usr/bin/env node
/**
 * Production smoke script for PrezzReali.
 *
 * Read-only HTTP checks against prezzreali.mt. Never mutates DB,
 * never scrapes Amazon, never requires secrets.
 *
 * Usage:
 *   node scripts/smoke-production.js
 *   BASE_URL=https://staging.prezzreali.mt node scripts/smoke-production.js
 */

const BASE_URL = (process.env.BASE_URL || 'https://prezzreali.mt').replace(/\/$/, '');
const TIMEOUT_MS = Number(process.env.SMOKE_TIMEOUT_MS || 15000);
const USER_AGENT = 'PrezzReali-SmokeBot/1.0 (read-only)';
const EXPECT_WORKERS_OFF = process.env.EXPECT_WORKERS_OFF === 'true';

const ASIN_RE = /\/product\/([A-Z0-9]{10})/;
const FALLBACK_ASIN = process.env.SMOKE_FALLBACK_ASIN || 'B0D795NVCM';

const results = [];
let failed = false;

function record(name, ok, detail) {
  results.push({ name, ok, detail });
  const tag = ok ? 'PASS' : 'FAIL';
  console.log(`[${tag}] ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failed = true;
}

async function fetchWithTimeout(url, opts = {}) {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, {
      redirect: 'follow',
      headers: { 'user-agent': USER_AGENT, accept: opts.accept || '*/*' },
      signal: controller.signal,
      ...opts,
    });
  } finally {
    clearTimeout(t);
  }
}

async function getText(url) {
  const res = await fetchWithTimeout(url, { accept: 'text/html,*/*' });
  const body = await res.text();
  return { status: res.status, body };
}

async function getJson(url) {
  const res = await fetchWithTimeout(url, { accept: 'application/json' });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* leave null */
  }
  return { status: res.status, json, raw: text };
}

async function checkHomepage() {
  try {
    const { status, body } = await getText(`${BASE_URL}/`);
    if (status !== 200) {
      record('homepage 200', false, `status=${status}`);
      return null;
    }
    record('homepage 200', true);
    const m = body.match(ASIN_RE);
    return m ? m[1] : null;
  } catch (e) {
    record('homepage 200', false, e.message);
    return null;
  }
}

async function checkHealth() {
  try {
    const { status, json } = await getJson(`${BASE_URL}/api/health`);
    if (status !== 200 || !json) {
      record('/api/health 200', false, `status=${status}`);
      return;
    }
    record('/api/health 200', true);

    const requiredKeys = ['workerMode', 'snapshotIndexStatus'];
    const missing = requiredKeys.filter((k) => !(k in json));
    if (missing.length) {
      record('/api/health new shape', false, `missing keys: ${missing.join(', ')} (old backend image?)`);
    } else {
      record('/api/health new shape', true);
    }

    if (json.workerMode && typeof json.workerMode === 'object') {
      const enabled = Object.entries(json.workerMode)
        .filter(([, v]) => v === true)
        .map(([k]) => k);
      if (enabled.length && EXPECT_WORKERS_OFF) {
        record('workers off', false, `enabled: ${enabled.join(', ')}`);
      } else if (enabled.length) {
        record('worker mode reported', true, `enabled: ${enabled.join(', ')}`);
      } else {
        record('workers off', true);
      }
    }
  } catch (e) {
    record('/api/health 200', false, e.message);
  }
}

async function checkProductsList() {
  try {
    const { status, json } = await getJson(`${BASE_URL}/api/products?limit=3`);
    if (status !== 200 || !json) {
      record('/api/products?limit=3', false, `status=${status}`);
      return null;
    }
    const products = Array.isArray(json) ? json : json.products;
    if (!Array.isArray(products)) {
      record('/api/products?limit=3', false, 'no products[] in response (old shape?)');
      return null;
    }
    record('/api/products?limit=3', true, `count=${products.length}`);
    const first = products[0];
    return first && first.asin ? first.asin : null;
  } catch (e) {
    record('/api/products?limit=3', false, e.message);
    return null;
  }
}

async function checkSearch() {
  try {
    const { status, json } = await getJson(`${BASE_URL}/api/search?q=iphone&limit=2`);
    if (status !== 200 || !json) {
      record('/api/search?q=iphone', false, `status=${status}`);
      return;
    }
    const products = json.products || json.results;
    if (!Array.isArray(products)) {
      record('/api/search?q=iphone', false, 'no products[]/results[] (old shape?)');
      return;
    }
    record('/api/search?q=iphone', true, `mode=${json.mode || 'n/a'} count=${products.length}`);
  } catch (e) {
    record('/api/search?q=iphone', false, e.message);
  }
}

async function checkProductApi(asin) {
  try {
    const { status, json } = await getJson(`${BASE_URL}/api/products/${asin}`);
    if (status !== 200 || !json) {
      record(`/api/products/${asin}`, false, `status=${status}`);
      return;
    }
    if (!json.asin || !Array.isArray(json.prices)) {
      record(`/api/products/${asin}`, false, 'missing asin or prices[] (old shape?)');
      return;
    }
    record(`/api/products/${asin}`, true, `prices=${json.prices.length} title=${(json.canonicalTitle || '').slice(0, 40)}`);
  } catch (e) {
    record(`/api/products/${asin}`, false, e.message);
  }
}

async function checkProductRoute(asin) {
  try {
    const { status } = await getText(`${BASE_URL}/product/${asin}`);
    if (status !== 200) {
      record(`/product/${asin} (SPA shell)`, false, `status=${status}`);
      return;
    }
    record(`/product/${asin} (SPA shell)`, true);
  } catch (e) {
    record(`/product/${asin} (SPA shell)`, false, e.message);
  }
}

async function main() {
  console.log(`PrezzReali production smoke — ${BASE_URL}`);
  console.log(`(read-only; no DB writes; no Amazon scraping)\n`);

  const homepageAsin = await checkHomepage();
  await checkHealth();
  const listAsin = await checkProductsList();
  await checkSearch();

  const asin = homepageAsin || listAsin || FALLBACK_ASIN;
  const source = homepageAsin
    ? 'homepage'
    : listAsin
    ? '/api/products'
    : 'fallback';
  console.log(`\nUsing ASIN ${asin} (source: ${source}) for product checks`);

  await checkProductApi(asin);
  await checkProductRoute(asin);

  const passed = results.filter((r) => r.ok).length;
  const total = results.length;
  console.log(`\nSummary: ${passed}/${total} checks passed`);

  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error('Fatal error:', e);
  process.exit(2);
});
