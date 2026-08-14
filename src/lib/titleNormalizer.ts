/**
 * Amazon Title Normalization
 * 
 * RULE: Transform noisy Amazon titles into comparable forms
 * without losing product identity.
 * 
 * Principles:
 * - Never translate titles
 * - Never "correct" semantically  
 * - Remove marketing noise
 * - Preserve identity signals (brand, model, capacity, reference)
 */

/**
 * Multilingual stop-words (intentionally minimal)
 * These add no identity value and pollute comparisons.
 */
const STOP_WORDS = new Set([
  // EN
  "with", "and", "for", "new", "original", "official", "latest", "version",
  "edition", "model", "series", "generation", "gen", "the", "a", "an",
  // FR
  "avec", "pour", "nouveau", "nouvelle", "officiel", "officielle", "version",
  "édition", "modèle", "série", "génération", "le", "la", "les", "un", "une",
  // IT
  "con", "per", "nuovo", "nuova", "originale", "ufficiale", "versione",
  "edizione", "modello", "serie", "generazione", "il", "la", "i", "le", "un", "una",
  // ES
  "con", "para", "nuevo", "nueva", "original", "oficial", "versión",
  "edición", "modelo", "serie", "generación", "el", "la", "los", "las", "un", "una",
  // DE
  "mit", "für", "neu", "neue", "neuer", "original", "offiziell", "offizielle",
  "version", "ausgabe", "modell", "serie", "generation", "der", "die", "das", "ein", "eine",
]);

/**
 * Unit patterns to normalize (not remove - they're identity signals)
 */
const UNIT_NORMALIZATIONS: [RegExp, string][] = [
  [/(\d+)\s*gb/gi, "$1gb"],
  [/(\d+)\s*tb/gi, "$1tb"],
  [/(\d+)\s*mb/gi, "$1mb"],
  [/(\d+)\s*cm/gi, "$1cm"],
  [/(\d+)\s*mm/gi, "$1mm"],
  [/(\d+)\s*inch(es)?/gi, "$1in"],
  [/(\d+)\s*in\b/gi, "$1in"],
  [/(\d+)\s*"/gi, "$1in"],
  [/(\d+)\s*hz/gi, "$1hz"],
  [/(\d+)\s*w\b/gi, "$1w"],
  [/(\d+)\s*mah/gi, "$1mah"],
  [/(\d+)\s*v\b/gi, "$1v"],
  [/(\d+)\s*mp/gi, "$1mp"],
];

/**
 * Ambiguous terms that signal potential mismatches
 * These should trigger caution in matching.
 */
export const AMBIGUOUS_SIGNALS = [
  "compatible",
  "replacement",
  "alternative",
  "generic",
  "third party",
  "third-party",
  "aftermarket",
  "oem",
  "copy",
  "replica",
  "similar",
  "like",
  "type",
  "style",
  "fit for",
  "fits",
  "suitable for",
] as const;

/**
 * Check if a title contains ambiguous signals
 * that should prevent automatic matching.
 */
export function hasAmbiguousSignals(title: string): boolean {
  const lower = title.toLowerCase();
  return AMBIGUOUS_SIGNALS.some(signal => lower.includes(signal));
}

/**
 * MAIN: Normalize an Amazon title for comparison.
 * 
 * This is deterministic and auditable.
 * Same input always produces same output.
 */
export function normalizeAmazonTitle(rawTitle: string): string {
  let normalized = rawTitle
    .toLowerCase()
    // Remove content in parentheses (marketing noise)
    .replace(/\([^)]*\)/g, " ")
    // Remove content in brackets
    .replace(/\[[^\]]*\]/g, " ")
    // Normalize separators
    .replace(/[-–—_/|]/g, " ")
    // Normalize units (before removing punctuation)
    .replace(/(\d+)\s*['"](?=\s|$)/g, "$1in "); // 5" -> 5in

  // Apply unit normalizations
  for (const [pattern, replacement] of UNIT_NORMALIZATIONS) {
    normalized = normalized.replace(pattern, replacement);
  }

  normalized = normalized
    // Remove remaining punctuation (preserve letters, numbers, spaces)
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    // Normalize whitespace
    .replace(/\s+/g, " ")
    .trim();

  // Tokenize, filter, and rejoin
  const tokens = normalized
    .split(" ")
    .filter(token => 
      token.length > 1 && 
      !STOP_WORDS.has(token)
    );

  return tokens.join(" ");
}

/**
 * Extract brand from a title (heuristic).
 * Assumes brand is typically the first 1-2 words.
 */
export function extractBrand(rawTitle: string): string | null {
  const normalized = rawTitle.toLowerCase().trim();
  
  // Known brands (expand as needed)
  const KNOWN_BRANDS = [
    "apple", "samsung", "sony", "lg", "google", "microsoft", "amazon",
    "huawei", "xiaomi", "oneplus", "oppo", "vivo", "realme", "motorola",
    "nokia", "asus", "acer", "lenovo", "hp", "dell", "logitech", "razer",
    "bose", "jbl", "sennheiser", "anker", "belkin", "sandisk", "western digital",
    "seagate", "kingston", "corsair", "nvidia", "amd", "intel",
  ];
  
  for (const brand of KNOWN_BRANDS) {
    if (normalized.startsWith(brand + " ") || normalized.startsWith(brand + ",")) {
      return brand;
    }
  }
  
  // Fallback: first word if it looks like a brand (capitalized in original)
  const firstWord = rawTitle.trim().split(/\s+/)[0];
  if (firstWord && /^[A-Z][a-z]+$/.test(firstWord)) {
    return firstWord.toLowerCase();
  }
  
  return null;
}

/**
 * Extract model reference if present (e.g., "SM-S918B", "A2941")
 */
export function extractModelReference(rawTitle: string): string | null {
  // Common model patterns
  const patterns = [
    /\b([A-Z]{1,3}[-]?[A-Z0-9]{3,10})\b/i,  // SM-S918B, A2941
    /\b(model\s*#?\s*[A-Z0-9]{3,10})\b/i,    // Model A1234
  ];
  
  for (const pattern of patterns) {
    const match = rawTitle.match(pattern);
    if (match) {
      return match[1].toUpperCase().replace(/\s+/g, "");
    }
  }
  
  return null;
}

/**
 * Extract key attributes (capacity, dimensions) as a structured object.
 */
export function extractKeyAttributes(rawTitle: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const lower = rawTitle.toLowerCase();
  
  // Storage capacity
  const storageMatch = lower.match(/(\d+)\s*(gb|tb)/i);
  if (storageMatch) {
    attrs.storage = `${storageMatch[1]}${storageMatch[2].toLowerCase()}`;
  }
  
  // RAM
  const ramMatch = lower.match(/(\d+)\s*gb\s*(ram|memory)/i);
  if (ramMatch) {
    attrs.ram = `${ramMatch[1]}gb`;
  }
  
  // Screen size
  const screenMatch = lower.match(/(\d+(?:\.\d+)?)\s*(inch|in|"|'')/i);
  if (screenMatch) {
    attrs.screen = `${screenMatch[1]}in`;
  }
  
  // Color (basic extraction)
  const colors = ["black", "white", "silver", "gold", "blue", "red", "green", "pink", "purple", "gray", "grey"];
  for (const color of colors) {
    if (lower.includes(color)) {
      attrs.color = color;
      break;
    }
  }
  
  return attrs;
}

/**
 * Generate a hash of key attributes for comparison.
 */
export function generateAttributesHash(attrs: Record<string, string>): string {
  const sorted = Object.entries(attrs)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}:${v}`)
    .join("|");
  
  // Simple hash (in production, use a proper hash function)
  let hash = 0;
  for (let i = 0; i < sorted.length; i++) {
    const char = sorted.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash;
  }
  
  return Math.abs(hash).toString(16).padStart(8, "0");
}
