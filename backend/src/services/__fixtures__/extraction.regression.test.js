/**
 * Extraction regression harness.
 *
 * Iterates over every fixture in `__fixtures__/extraction/` listed in
 * `manifest.json`, parses the HTML through the production extractors, and
 * asserts the result matches `expected`. Any drift = CI failure.
 *
 * Adding a fixture:
 *   1. Run the worker with DUMP_HYDRATION_FAILURES=1 to populate
 *      `dev-captures/`, or hand-craft a minimal HTML snippet that pins the
 *      regression you care about.
 *   2. Move the file into `__fixtures__/extraction/` with a descriptive name.
 *   3. Add an entry to `manifest.json` with the expected extractor output.
 *
 * Only assert fields you actually pinned. The runner ignores fields not
 * declared in `expected`, so you don't have to lock down unrelated outputs.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cheerio from 'cheerio';
import {
  extractMaltaShippingWithSource,
  extractPrice,
  classifyAvailability,
} from '../productHydrator.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_DIR = path.join(HERE, 'extraction');

async function loadManifest() {
  const raw = await fs.readFile(path.join(FIXTURE_DIR, 'manifest.json'), 'utf8');
  const parsed = JSON.parse(raw);
  return parsed.fixtures || [];
}

function runExtractors(html) {
  const $ = cheerio.load(html);
  const shipping = extractMaltaShippingWithSource($);
  const price = extractPrice($);
  const availabilityStatus = classifyAvailability($, html);
  return {
    basePrice: price?.basePrice ?? null,
    currency: price?.currency ?? null,
    shippingPrice: shipping.price,
    shippingPriceSource: shipping.source,
    availabilityStatus,
  };
}

describe('extraction regression fixtures', async () => {
  const fixtures = await loadManifest();
  for (const fx of fixtures) {
    it(`pins ${fx.file}: ${fx.description}`, async () => {
      const html = await fs.readFile(path.join(FIXTURE_DIR, fx.file), 'utf8');
      const actual = runExtractors(html);
      for (const [key, want] of Object.entries(fx.expected)) {
        assert.deepStrictEqual(
          actual[key],
          want,
          `${fx.file}: ${key} expected ${JSON.stringify(want)}, got ${JSON.stringify(actual[key])}`,
        );
      }
    });
  }
});
