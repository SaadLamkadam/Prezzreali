import * as cheerio from 'cheerio';

/**
 * Malta-context page validator.
 *
 * After we bootstrap a Malta session and post the address-change, every
 * subsequent product page Amazon serves should show Malta as the delivery
 * destination. When the session silently downgrades (WAF served us a
 * domestic page without breaking the HTTP contract), prices and shipping
 * costs reflect the WRONG country — the user gets German shipping costs
 * for a Malta delivery, etc.
 *
 * This module classifies a rendered PDP body as:
 *   - 'confirmed'  — body contains explicit Malta delivery markers
 *   - 'rejected'   — body explicitly states no Malta delivery
 *   - 'unknown'    — neither signal found; can't tell from the body alone
 *
 * The verdict is stamped onto the price row as `pageContextConfirmed`
 * (boolean | null). Downstream code can use it to gate "confirmed"
 * shipping sources or to alert ops when degradedSessionRate spikes.
 *
 * Pure function — operates on the HTML string, no IO. Safe to call from
 * the hot path; ~O(N) regex scans on a slice of the body.
 */

// Positive markers: strings that appear in the rendered PDP only when
// Amazon has confirmed the delivery address is in Malta. We accept three
// kinds of evidence — listed in order of specificity:
//
//   1. Localized "Deliver to Malta" phrasing in the delivery block.
//   2. Maltese postcodes (VLT/SLM/STJ + 4 digits) — Amazon prints the
//      user's address on the delivery banner, and our test address is
//      "VLT 1112". A Maltese postcode in the page body is unambiguous
//      proof we're seeing the Malta-context render.
//   3. Maltese city names — Amazon sometimes truncates the country and
//      shows only the locality. Less specific than (2) but still a strong
//      signal because no other EU marketplace would naturally print these.
const MALTA_CONFIRM_PATTERNS = [
  // 1. Country-level delivery phrasing.
  /Deliver(?:ing)?\s+to\s+Malta/i,
  /Liefer(?:ung|n)?\s+nach\s+Malta/i,             // DE
  /Spedi(?:re|zione|sci)?\s+(?:a|in)\s+Malta/i,   // IT
  /Livr(?:er|aison)?\s+(?:à|en|vers)\s+Malta/i,   // FR
  /Env[ií]o\s+(?:a|en|hacia)\s+Malta/i,           // ES "Envío a Malta"
  /Env(?:iar|íos)\s+(?:a|en|hacia)\s+Malta/i,     // ES infinitive / plural
  // 2. Maltese postcode prefixes followed by 3-4 digits. These are the
  //    canonical formats — VLT 1112, SLM 1234, BKR 0123, MST 2345, STJ 9876.
  /\b(?:VLT|SLM|BKR|MST|STJ|GZR|HMR|MSD|PTA|QRM|RBT|SLN|TXN|XBX|ZBG|ZBR|ZJT|ZRQ)\s?\d{3,4}\b/i,
  // 3. Maltese locality names. Limited to those distinctive enough that
  //    they don't false-match other EU pages.
  /\b(?:Valletta|Birkirkara|Sliema|Mosta|Qormi|Mellie[ħh]a|Gozo|Ħamrun|Hamrun|San\s+Ġiljan|St\s+Julian['’]?s?)\b/i,
];

// Negative markers: explicit "we don't ship to Malta" copy. When present
// the verdict is 'rejected'.
const MALTA_REJECT_PATTERNS = [
  /We do not deliver to Malta/i,
  /This item cannot be shipped to (?:your selected|Malta)/i,
  /Lieferung nach Malta nicht möglich/i,
  /non spedibile a Malta/i,
  /ne peut pas être livré à Malta/i,
  /no se puede enviar a Malta/i,
];

/**
 * @param {string} html
 * @returns {{verdict: 'confirmed'|'rejected'|'unknown', matched: string|null}}
 */
export function classifyMaltaPageContext(html) {
  if (typeof html !== 'string' || html.length === 0) {
    return { verdict: 'unknown', matched: null };
  }
  // Scan strategy: parse the DOM and scan the body text only. The old
  // `html.indexOf('<body')` shortcut was unreliable because Amazon's inline
  // bootloader JS contains the literal string `'<body'` inside templated
  // strings — that match pointed back into the head, not the real body.
  //
  // Cheerio gives us a tag-aware extraction. Strip `<script>` and `<style>`
  // first so the regex doesn't burn cycles on minified JS.
  let slice;
  try {
    const $ = cheerio.load(html);
    $('script, style, noscript').remove();
    slice = $('body').text() || $.text();
  } catch {
    slice = html;
  }

  for (const pat of MALTA_REJECT_PATTERNS) {
    const m = slice.match(pat);
    if (m) return { verdict: 'rejected', matched: m[0] };
  }
  for (const pat of MALTA_CONFIRM_PATTERNS) {
    const m = slice.match(pat);
    if (m) return { verdict: 'confirmed', matched: m[0] };
  }
  return { verdict: 'unknown', matched: null };
}

/**
 * Boolean convenience: true when the page explicitly confirms Malta
 * delivery, false when rejected, null otherwise. Use this to populate
 * the `pageContextConfirmed` field on the price row.
 */
export function isMaltaPageContextConfirmed(html) {
  const { verdict } = classifyMaltaPageContext(html);
  if (verdict === 'confirmed') return true;
  if (verdict === 'rejected') return false;
  return null;
}

// Lightweight aggregate counters for /api/health/workers
// degradedSessionRate. Counted per hydration call from productHydrator.
const counters = {
  total: 0,
  confirmed: 0,
  rejected: 0,
  unknown: 0,
};

// Ring buffer of the last N `unknown`-verdict HTML samples. Each sample
// is a 300-char snippet from the start of the body, used by ops to
// calibrate the regex bank against what Amazon actually serves.
//
// Cap intentionally small — this lives in process memory; if the regex
// bank ever needs more signal, dump the full HTML to a side collection
// instead of growing this buffer.
const UNKNOWN_SAMPLE_CAP = Number(process.env.PAGE_CONTEXT_SAMPLE_CAP) || 20;
const UNKNOWN_SAMPLE_CHARS = 300;
const unknownSamples = [];

export function recordPageContextOutcome(verdict, html = null) {
  counters.total += 1;
  if (verdict === 'confirmed') counters.confirmed += 1;
  else if (verdict === 'rejected') counters.rejected += 1;
  else {
    counters.unknown += 1;
    if (typeof html === 'string' && html.length > 0) {
      // Slice the delivery-block region first — the head/body bootstrap is
      // 200kB of inline <script> and tells us nothing about Malta context.
      const deliveryMarkers = [
        '#mir-layout-DELIVERY_BLOCK',
        'delivery-message',
        'amazonGlobal_feature_div',
        'shippingMessageInsideBuyBox',
      ];
      let snippetSource = html;
      let foundMarker = false;
      for (const marker of deliveryMarkers) {
        const idx = html.indexOf(marker);
        if (idx > 0) {
          snippetSource = html.slice(Math.max(0, idx - 50), idx + 500);
          foundMarker = true;
          break;
        }
      }
      if (!foundMarker) {
        const bodyIdx = html.indexOf('<body');
        if (bodyIdx > 0) snippetSource = html.slice(bodyIdx, bodyIdx + 800);
      }
      const snippet = snippetSource
        .replace(/<[^>]{0,200}>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, UNKNOWN_SAMPLE_CHARS);
      unknownSamples.push({ at: new Date().toISOString(), snippet });
      while (unknownSamples.length > UNKNOWN_SAMPLE_CAP) unknownSamples.shift();
    }
  }
}

/**
 * `degradedSessionRate` = fraction of hydrations whose page body did NOT
 * confirm Malta context (rejected + unknown). Use as the canonical signal
 * for "is the session pool actually getting Malta pages?". 0 = perfect;
 * 1 = every session is degraded.
 */
export function getPageContextStats() {
  const t = counters.total;
  return {
    total: t,
    confirmed: counters.confirmed,
    rejected: counters.rejected,
    unknown: counters.unknown,
    degradedSessionRate: t === 0 ? null : (counters.rejected + counters.unknown) / t,
    unknownSamples: unknownSamples.slice(-UNKNOWN_SAMPLE_CAP),
  };
}

export function _resetPageContextCountersForTests() {
  counters.total = 0;
  counters.confirmed = 0;
  counters.rejected = 0;
  counters.unknown = 0;
  unknownSamples.length = 0;
}
