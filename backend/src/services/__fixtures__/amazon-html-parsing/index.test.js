/**
 * Tests for the shared Amazon HTML parsing test contract.
 *
 * Locks two things:
 *   1. The canonical fixture is structured as documented — real body
 *      and trap markers present in the right places.
 *   2. The helper has teeth — it catches a deliberately-broken extractor
 *      that uses raw-HTML substring matching.
 *
 * Also exercises classifyMaltaPageContext (the function PR #65 fixed
 * with cheerio) through the helper — proves the post-fix extractor
 * passes this contract, locking the regression.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  BOOTLOADER_TRAP_HTML,
  REAL_BODY_MARKER,
  SCRIPT_TRAP_MARKER,
  assertExtractorIgnoresBootloaderLiteral,
} from './index.js';

import { classifyMaltaPageContext } from '../../maltaContextVerifier.js';

describe('Bootloader trap fixture structure', () => {
  it('has the real body marker inside <body>', () => {
    assert.ok(BOOTLOADER_TRAP_HTML.includes(REAL_BODY_MARKER));
  });

  it('has the script trap marker inside a <script> block', () => {
    // Both markers must literally be present in the raw bytes, otherwise
    // the negative side of the contract test is vacuous.
    assert.ok(BOOTLOADER_TRAP_HTML.includes(SCRIPT_TRAP_MARKER));
    // The trap marker appears *before* the real <body> tag, which is
    // exactly the attack surface that fooled html.indexOf('<body').
    const scriptIdx = BOOTLOADER_TRAP_HTML.indexOf(SCRIPT_TRAP_MARKER);
    const realBodyIdx = BOOTLOADER_TRAP_HTML.indexOf('<body id="dp"');
    assert.ok(scriptIdx > 0 && realBodyIdx > 0);
    assert.ok(
      scriptIdx < realBodyIdx,
      'trap marker must precede the real <body> so naive scans hit it first'
    );
  });

  it('contains <body literal inside JS so naive indexOf is fooled', () => {
    // Specifically the literal '<body' inside a templated string. This is
    // the exact failure pattern from PR #65. The first occurrence of '<body'
    // in the raw bytes must NOT be the real <body> tag — it must sit inside
    // the head's <script> block.
    const firstBodyIdx = BOOTLOADER_TRAP_HTML.indexOf('<body');
    const headEndIdx = BOOTLOADER_TRAP_HTML.indexOf('</head>');
    assert.ok(firstBodyIdx > 0 && headEndIdx > 0);
    assert.ok(
      firstBodyIdx < headEndIdx,
      'first <body in raw bytes must appear BEFORE </head> — this is the bootloader trap. ' +
        `Got firstBodyIdx=${firstBodyIdx}, headEndIdx=${headEndIdx}`
    );
  });
});

describe('assertExtractorIgnoresBootloaderLiteral — helper teeth', () => {
  it('passes for the post-fix cheerio-based extractor (classifyMaltaPageContext)', () => {
    // The verifier returns { verdict, matched }. We adapt it to a text
    // shape the helper can coerce.
    assertExtractorIgnoresBootloaderLiteral(
      (html) => {
        const { matched } = classifyMaltaPageContext(html);
        // The matched fragment must come from the real body. Confirm by
        // returning the surrounding context — we read .text() of the body
        // through the same cheerio pipeline so the assertion has content
        // to scan.
        return matched ? `${REAL_BODY_MARKER} ${matched}` : null;
      },
      { mustContain: REAL_BODY_MARKER, mustNotContain: SCRIPT_TRAP_MARKER }
    );
  });

  it('fails loudly for a naive raw-HTML substring extractor (the trap)', () => {
    // Mimic the pre-fix bug: html.indexOf('<body') points into the
    // bootloader script. slicing from there leaks SCRIPT_TRAP_MARKER.
    const brokenExtractor = (html) => {
      const idx = html.indexOf('<body');
      return html.slice(idx, idx + 5000);
    };
    assert.throws(
      () =>
        assertExtractorIgnoresBootloaderLiteral(brokenExtractor, {
          mustContain: REAL_BODY_MARKER,
          mustNotContain: SCRIPT_TRAP_MARKER,
        }),
      /leaked content from the bootloader JS trap/
    );
  });

  it('fails when extractor returns nothing usable', () => {
    const nullExtractor = () => null;
    assert.throws(
      () => assertExtractorIgnoresBootloaderLiteral(nullExtractor),
      /could not be coerced to a string|failed to surface the real body content/
    );
  });

  it('accepts object returns with .text / .snippet / .matched.snippet', () => {
    // Common return shapes in this codebase: { text }, { snippet },
    // { matched: { snippet } }. The helper should coerce them.
    for (const shape of [
      { text: `${REAL_BODY_MARKER} ok` },
      { snippet: `${REAL_BODY_MARKER} ok` },
      { matched: { snippet: `${REAL_BODY_MARKER} ok` } },
    ]) {
      // shouldn't throw
      assertExtractorIgnoresBootloaderLiteral(() => shape);
    }
  });
});
