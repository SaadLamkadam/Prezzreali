/**
 * Shared test contract for the Amazon HTML Parsing Rule (CLAUDE.md).
 *
 * Every new Amazon-HTML extractor / validator / parser must have a test
 * proving it can't be fooled by string literals inside Amazon's bootloader
 * JS. Rather than each test author hand-rolling a fixture, this module
 * exports a single canonical fixture plus a one-call assertion helper.
 *
 * Use:
 *
 *   import { describe, it } from 'node:test';
 *   import { assertExtractorIgnoresBootloaderLiteral } from '../__fixtures__/amazon-html-parsing/index.js';
 *
 *   describe('myNewExtractor', () => {
 *     it('does not match inside the bootloader trap', () => {
 *       assertExtractorIgnoresBootloaderLiteral(
 *         (html) => myNewExtractor(html),
 *         { mustContain: 'REAL_BODY_MARKER', mustNotContain: 'SCRIPT_TRAP_MARKER' }
 *       );
 *     });
 *   });
 *
 * The fixture itself is a real-looking Amazon PDP shell with:
 *   - `<body` and `</body>` literals inside multiple <script> blocks
 *   - A `<noscript>` block containing another `<body` literal
 *   - An authentic <body> with a `REAL_BODY_MARKER` token and a Malta
 *     delivery line ("Delivery to Malta", "Lieferung nach Malta")
 *
 * An extractor that satisfies the rule will return content containing
 * `REAL_BODY_MARKER` and NOT containing `SCRIPT_TRAP_MARKER`. An extractor
 * that uses naive substring/regex on the raw HTML will fail at least one
 * of those assertions.
 */

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const BOOTLOADER_TRAP_HTML = readFileSync(
  path.join(HERE, 'bootloader-trap.html'),
  'utf8'
);

export const SCRIPT_TRAP_MARKER = 'SCRIPT_TRAP_MARKER';
export const REAL_BODY_MARKER = 'REAL_BODY_MARKER';

/**
 * Run the supplied extractor against the canonical fixture and assert it
 * obeys the Amazon HTML Parsing Rule.
 *
 * @param {(html: string) => string | { text?: string } | { matched?: { snippet?: string } } | unknown} extract
 *   The extractor under test. Must accept raw HTML. May return either the
 *   extracted string directly, or an object that has `text`, `snippet`, or
 *   `matched.snippet` — covering the common shapes used in this codebase.
 * @param {{ mustContain?: string, mustNotContain?: string }} [opts]
 *   Defaults to mustContain=REAL_BODY_MARKER, mustNotContain=SCRIPT_TRAP_MARKER.
 */
export function assertExtractorIgnoresBootloaderLiteral(extract, opts = {}) {
  const mustContain = opts.mustContain ?? REAL_BODY_MARKER;
  const mustNotContain = opts.mustNotContain ?? SCRIPT_TRAP_MARKER;

  const raw = extract(BOOTLOADER_TRAP_HTML);
  const haystack = coerceToString(raw);

  if (typeof haystack !== 'string') {
    assert.fail(
      `Extractor returned ${typeof raw} which could not be coerced to a string. ` +
        `Expected a string, or an object with .text / .snippet / .matched.snippet.`
    );
  }

  assert.ok(
    haystack.includes(mustContain),
    `Extractor failed to surface the real body content (looked for "${mustContain}"). ` +
      `Got: ${haystack.slice(0, 200)}...`
  );
  assert.ok(
    !haystack.includes(mustNotContain),
    `Extractor leaked content from the bootloader JS trap (found "${mustNotContain}"). ` +
      `This means it matched a string literal inside <script>, not the real <body>. ` +
      `Use cheerio + strip <script>/<style>/<noscript> instead of raw indexOf/regex. ` +
      `See CLAUDE.md → "Amazon HTML Parsing Rule".`
  );
}

function coerceToString(value) {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') {
    if (typeof value.text === 'string') return value.text;
    if (typeof value.snippet === 'string') return value.snippet;
    if (value.matched && typeof value.matched.snippet === 'string') {
      return value.matched.snippet;
    }
  }
  return null;
}
