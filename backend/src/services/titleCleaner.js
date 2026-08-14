/**
 * Clean SEO-stuffed Amazon titles. Strategy:
 *   1. If title is short enough, keep as-is.
 *   2. Otherwise, cut at the first ':' or ' - ' or ', ' separator that
 *      leaves at least 25 characters — that's almost always where the
 *      product name ends and the spec dump begins.
 *   3. As a last resort, hard-cap at 90 chars at a word boundary.
 *   4. Finally, strip trailing marketplace-language brand attribution
 *      ("von Sony", "di Apple", "de Samsung", "par LG", "by Anker"),
 *      including the no-space variant ("Consolevon Sony") that leaks
 *      from Amazon DE/IT/FR/ES result rows.
 */

// Match a trailing "<preposition> <Brand>" attribution. Two entry conditions:
//   - separated by whitespace from the prior word ("Console von Sony"), or
//   - glued directly to the prior lowercase letter ("Consolevon Sony").
// The brand token must be Title Case to avoid eating ordinary words.
const TRAILING_BRAND_ATTRIBUTION = /(?:\s+|(?<=[a-z]))(?:von|di|de|par|by)\s+[A-Z][A-Za-z0-9'’\-]+\s*$/i;

function stripBrandAttribution(title) {
  const stripped = title.replace(TRAILING_BRAND_ATTRIBUTION, '').trim();
  // Refuse to strip when it would leave a stub — protects e.g. "Eau de Toilette".
  return stripped.length >= 10 ? stripped : title;
}

export function cleanTitle(t) {
  const collapsed = String(t || '').replace(/\s+/g, ' ').trim();
  // Short, clean titles pass through the length checks, but still get
  // brand-attribution stripping — that bug shows up on short titles too.
  if (collapsed.length <= 60) return stripBrandAttribution(collapsed);

  // Otherwise, look for the first SEO-spec-dump boundary.
  // ':' is the strongest signal — Amazon often uses it after the model name.
  const separators = [
    collapsed.indexOf(':'),
    collapsed.indexOf(' – '),
    collapsed.indexOf(' — '),
    collapsed.indexOf(' - '),
    collapsed.indexOf(', '),
  ].filter((i) => i >= 18 && i <= 100);

  if (separators.length > 0) {
    return stripBrandAttribution(collapsed.slice(0, Math.min(...separators)).trim());
  }

  // No separator found — hard cap at ~90 chars at a word boundary.
  const hardCap = collapsed.slice(0, 90);
  const lastSpace = hardCap.lastIndexOf(' ');
  const capped = (lastSpace > 50 ? hardCap.slice(0, lastSpace) : hardCap).trim() + '…';
  return stripBrandAttribution(capped);
}
