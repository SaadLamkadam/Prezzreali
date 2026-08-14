/**
 * Search Scoring Engine
 * 
 * RULE: Price NEVER decides which product appears first.
 * Search relevance is independent of pricing.
 * 
 * Scoring hierarchy:
 * 1. Exact model/reference match (+50)
 * 2. Strong token match (m5, s23, rtx4090) (+30)
 * 3. Weak token match (pro, max, plus) (+5)
 * 4. Partial match (+2)
 * 
 * CRITICAL: Dimensional attributes (14", 16", 512GB) are HARD constraints.
 * A 14" product NEVER matches a 16" query.
 */

/**
 * Weak tokens - common marketing terms that shouldn't drive search alone
 */
const WEAK_TOKENS = new Set([
  // Marketing suffixes
  'pro', 'max', 'plus', 'ultra', 'lite', 'mini', 'air', 'se',
  // Version indicators
  'new', 'latest', 'generation', 'gen', 'version', 'edition',
  // Common words
  'with', 'and', 'for', 'the', 'a', 'an',
  // Years
  '2024', '2025', '2026',
  // Ordinals
  '1st', '2nd', '3rd', '4th', '5th',
]);

/**
 * Strong token patterns - model numbers, chip names, specific identifiers
 */
const STRONG_TOKEN_PATTERNS = [
  /^[a-z]\d+$/i,           // m5, s23, a17
  /^[a-z]{2,3}\d+$/i,      // rtx4090, rx7900
  /^\d+[a-z]+$/i,          // 4090ti
  /^[a-z]+\d+[a-z]*$/i,    // snapdragon8
  /^\d{3,}$/,              // 256, 512, 1024 (capacities)
];

const ACCESSORY_HINTS = new Set([
  'charger', 'cable', 'adapter', 'dock', 'holder', 'mount', 'stand',
  'protector', 'sleeve', 'skin', 'cover', 'strap', 'wallet', 'case',
  'cradle', 'cord', 'plug', 'hub', 'tripod', 'lanyard', 'pouch',
  'controller', 'controllers', 'gamepad', 'headset', 'headphones',
  'remote', 'media', 'charging', 'station', 'grip', 'thumbstick',
  'thumbsticks', 'faceplate', 'faceplates', 'vertical', 'cooling',
  'game', 'games',
]);

const BEAUTY_BRAND_ALLOWLIST = new Set([
  'medicube', 'cosrx', 'tirtir', 'beautyofjoseon', 'beauty-of-joseon',
  'innisfree', 'laneige', 'sulwhasoo', 'haruharu', 'mediheal', 'numbuzin',
  'olay', 'cerave', 'cetaphil', 'la-roche-posay', 'roche-posay', 'eucerin',
  'nivea', 'vichy', 'avene', 'bioderma', 'klorane', 'caudalie',
  'paula', 'paulaschoice', 'theordinary', 'ordinary', 'inkey',
  'glossier', 'rare', 'fenty', 'charlotte', 'tilbury', 'huda',
  'clinique', 'estee', 'lancome', 'shiseido', 'sk-ii', 'skii',
  'kiehls', 'origins', 'drunk', 'elephant', 'sunday', 'riley',
]);

// =============================================================
// DIMENSIONAL ATTRIBUTE EXTRACTION
// =============================================================

/**
 * Dimension types that are HARD constraints
 * Mismatches in these = incompatible product
 */
export interface DimensionalAttributes {
  screenSize?: number;     // 14, 16 (inches)
  storageGB?: number;      // 256, 512, 1024
  ramGB?: number;          // 8, 16, 32
}

/**
 * Screen size patterns (inches)
 */
const SCREEN_SIZE_PATTERNS = [
  /(\d{1,2})["""'']\s*(?:inch|zoll)?/i,      // 16", 16", 16'
  /(\d{1,2})\s*(?:inch|inches|zoll|pouces?)/i,  // 16 inch, 16 Zoll
  /(\d{1,2})-inch/i,                          // 16-inch
];

/**
 * Storage patterns (GB/TB)
 */
const STORAGE_PATTERNS = [
  /(\d+)\s*(?:gb|go)/i,           // 512GB, 512 GB
  /(\d+)\s*tb/i,                   // 1TB, 2TB
];

/**
 * RAM patterns
 */
const RAM_PATTERNS = [
  /(\d+)\s*gb\s*(?:ram|memory|unified)/i,    // 16GB RAM
  /(\d+)\s*go\s*(?:ram|mémoire)/i,           // 16 Go RAM (French)
];

/**
 * Extract dimensional attributes from a string (query or title)
 */
export function extractDimensions(text: string | null | undefined): DimensionalAttributes {
  const attrs: DimensionalAttributes = {};
  if (!text) return attrs;
  const normalized = text.toLowerCase();

  // Extract screen size
  for (const pattern of SCREEN_SIZE_PATTERNS) {
    const match = normalized.match(pattern);
    if (match) {
      const size = parseInt(match[1], 10);
      // Valid screen sizes: 10-17 inches for laptops, 24-32 for monitors
      if ((size >= 10 && size <= 17) || (size >= 24 && size <= 34)) {
        attrs.screenSize = size;
        break;
      }
    }
  }

  // Also check for bare numbers that might be screen sizes (e.g., "macbook pro 16")
  if (!attrs.screenSize) {
    const bareNumberMatch = normalized.match(/\b(1[0-7]|24|27|32)\b/);
    if (bareNumberMatch) {
      // Only treat as screen size if context suggests it
      const context = normalized;
      if (context.includes('macbook') || context.includes('laptop') || 
          context.includes('monitor') || context.includes('display') ||
          context.includes('inch') || context.includes('screen')) {
        attrs.screenSize = parseInt(bareNumberMatch[1], 10);
      }
    }
  }

  // Extract storage
  for (const pattern of STORAGE_PATTERNS) {
    const match = normalized.match(pattern);
    if (match) {
      let size = parseInt(match[1], 10);
      // Convert TB to GB
      if (normalized.includes('tb')) {
        size *= 1024;
      }
      // Valid storage: 128GB to 8TB
      if (size >= 128 && size <= 8192) {
        attrs.storageGB = size;
        break;
      }
    }
  }

  // Extract RAM (only if clearly labeled)
  for (const pattern of RAM_PATTERNS) {
    const match = normalized.match(pattern);
    if (match) {
      const size = parseInt(match[1], 10);
      // Valid RAM: 4GB to 128GB
      if (size >= 4 && size <= 128) {
        attrs.ramGB = size;
        break;
      }
    }
  }

  return attrs;
}

/**
 * Check if two dimensional attributes are compatible
 * Returns false if any dimension conflicts
 */
export function areDimensionsCompatible(
  queryDims: DimensionalAttributes,
  productDims: DimensionalAttributes
): { compatible: boolean; conflicts: string[] } {
  const conflicts: string[] = [];

  // Screen size: HARD constraint
  if (queryDims.screenSize && productDims.screenSize) {
    if (queryDims.screenSize !== productDims.screenSize) {
      conflicts.push(`screen_size: query=${queryDims.screenSize}" vs product=${productDims.screenSize}"`);
    }
  }

  // Storage: Allow if product has MORE storage (upgrade)
  if (queryDims.storageGB && productDims.storageGB) {
    if (productDims.storageGB < queryDims.storageGB) {
      conflicts.push(`storage: query=${queryDims.storageGB}GB vs product=${productDims.storageGB}GB`);
    }
  }

  // RAM: Allow if product has MORE RAM (upgrade)
  if (queryDims.ramGB && productDims.ramGB) {
    if (productDims.ramGB < queryDims.ramGB) {
      conflicts.push(`ram: query=${queryDims.ramGB}GB vs product=${productDims.ramGB}GB`);
    }
  }

  return {
    compatible: conflicts.length === 0,
    conflicts,
  };
}

// =============================================================
// TOKEN CLASSIFICATION
// =============================================================

/**
 * Check if a token is "strong" (specific identifier)
 */
function isStrongToken(token: string): boolean {
  if (token.length < 2) return false;
  if (WEAK_TOKENS.has(token.toLowerCase())) return false;
  
  // Check against strong patterns
  for (const pattern of STRONG_TOKEN_PATTERNS) {
    if (pattern.test(token)) return true;
  }
  
  // Tokens with numbers mixed with letters are usually strong
  const hasLetter = /[a-z]/i.test(token);
  const hasNumber = /\d/.test(token);
  if (hasLetter && hasNumber) return true;
  
  return false;
}

/**
 * Check if a token is "weak" (generic marketing term)
 */
function isWeakToken(token: string): boolean {
  return WEAK_TOKENS.has(token.toLowerCase());
}

/**
 * Normalize a search query into tokens
 */
export function normalizeQuery(query: string | null | undefined): string[] {
  if (!query) return [];
  return query
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(t => t.length >= 2)
    .filter(t => !['the', 'a', 'an', 'and', 'or', 'for', 'with'].includes(t));
}

/**
 * Normalize a product title for matching
 */
export function normalizeTitle(title: string | null | undefined): string[] {
  if (!title) return [];
  const rawTokens = title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const tokens = rawTokens.filter(t => t.length >= 2);
  if (rawTokens.includes('playstation') && rawTokens.includes('5') && !tokens.includes('ps5')) {
    tokens.push('ps5');
  }
  return tokens;
}

// =============================================================
// SEARCH RESULT TYPES
// =============================================================

export interface SearchScoreResult {
  score: number;
  matchedTokens: string[];
  unmatchedQueryTokens: string[];
  strongMatches: string[];
  weakMatches: string[];
  isRelatedOnly: boolean;
  matchQuality: 'exact' | 'strong' | 'partial' | 'weak' | 'none';
  // NEW: Dimensional compatibility
  dimensionallyCompatible: boolean;
  dimensionalConflicts: string[];
  queryDimensions: DimensionalAttributes;
  productDimensions: DimensionalAttributes;
}

/**
 * Score weights — BRAND and MODEL beat everything else.
 *
 * Order of priority for ranking:
 *   1. Exact model reference (e.g. "M4", "WH-1000XM6")
 *   2. Brand match (e.g. "Apple", "Sony")
 *   3. Strong title tokens (rare/specific words)
 *   4. Weak title tokens (common words)
 *   5. Prefix-substring fallback
 *
 * Why brand/model first: a query like "apple" or "kenwood" is almost always
 * brand-intent. Returning a "Cyclamen mac… machine" because it shares a
 * substring with "mac" violates the user's mental model. We boost any product
 * where brand or model is a clean token match so those rise to the top.
 */
const WEIGHTS = {
  EXACT_MODEL: 80,      // Exact match on model reference (was 50)
  BRAND_MATCH: 60,      // Brand name match (was 15) — now beats title tokens
  STRONG_TOKEN: 25,     // Match on rare/specific title token
  WEAK_TOKEN: 4,        // Match on common token
  PARTIAL_MATCH: 1,     // Prefix substring fallback
} as const;

/**
 * Calculate search relevance score for a product
 * 
 * CRITICAL: This score is INDEPENDENT of price.
 * A product can have score 50 and be expensive.
 * A product can have score 5 and be cheap.
 * Price never influences this score.
 * 
 * CRITICAL: Dimensional attributes are HARD constraints.
 * A 14" MacBook NEVER matches a 16" query, regardless of other matches.
 */
export function calculateSearchScore(
  queryTokens: string[],
  productTitle: string,
  productBrand?: string | null,
  productModel?: string | null,
  originalQuery?: string
): SearchScoreResult {
  const titleTokens = normalizeTitle(productTitle);
  const brandTokens = productBrand ? normalizeTitle(productBrand) : [];
  const modelTokens = productModel ? normalizeTitle(productModel) : [];
  
  // Extract dimensions from query and product
  const queryDimensions = originalQuery ? extractDimensions(originalQuery) : {};
  const productDimensions = extractDimensions(productTitle);
  
  // Check dimensional compatibility
  const dimCheck = areDimensionsCompatible(queryDimensions, productDimensions);
  
  let score = 0;
  const matchedTokens: string[] = [];
  const unmatchedQueryTokens: string[] = [];
  const strongMatches: string[] = [];
  const weakMatches: string[] = [];
  
  // Check each query token — order matters:
  //   1. Exact model reference (rare/strong identifier)
  //   2. Brand match (high-intent for single-word queries)
  //   3. Title token match (general fallback)
  //
  // We also detect "brand appears in title" so e.g. an Amazon-scraped item
  // titled "Apple iPhone 17" without an explicit brand field still matches
  // a brand-intent query like "apple".
  for (const queryToken of queryTokens) {
    let matched = false;

    // 1) Exact model reference — highest priority
    if (modelTokens.includes(queryToken)) {
      score += WEIGHTS.EXACT_MODEL;
      matchedTokens.push(queryToken);
      strongMatches.push(queryToken);
      matched = true;
      continue;
    }

    // 2) Brand match (explicit brand field OR brand-as-title-prefix)
    //    Title-prefix detection: most product titles start with the brand,
    //    so the first 1-2 normalized tokens often carry brand identity.
    const isBrandHit =
      brandTokens.includes(queryToken) ||
      (titleTokens.length > 0 && titleTokens[0] === queryToken) ||
      (titleTokens.length > 1 && titleTokens[1] === queryToken);
    if (isBrandHit) {
      score += WEIGHTS.BRAND_MATCH;
      matchedTokens.push(queryToken);
      strongMatches.push(queryToken);
      matched = true;
      continue;
    }

    // 3) Exact title token match (general)
    if (titleTokens.includes(queryToken)) {
      if (isStrongToken(queryToken)) {
        score += WEIGHTS.STRONG_TOKEN;
        strongMatches.push(queryToken);
      } else if (isWeakToken(queryToken)) {
        score += WEIGHTS.WEAK_TOKEN;
        weakMatches.push(queryToken);
      } else {
        score += WEIGHTS.STRONG_TOKEN / 2;
        strongMatches.push(queryToken);
      }
      matchedTokens.push(queryToken);
      matched = true;
      continue;
    }
    
    // Check for partial match — but only with strict rules to avoid
    // false positives like "mac" matching "machine".
    //
    //   • For short query tokens (< 4 chars): require PREFIX match only.
    //     "mac" matches "macbook", "macos" — but NOT "machine".
    //   • For longer tokens (≥ 4 chars): allow prefix match either way
    //     so typos / partial typing still match (e.g. "iphon" → "iphone").
    const MIN_FUZZY_LEN = 4;
    let partialMatch = false;
    if (queryToken.length < MIN_FUZZY_LEN) {
      // strict prefix only — title token must START with the query token
      partialMatch = titleTokens.some(t => t.startsWith(queryToken));
    } else {
      // longer tokens — bidirectional prefix match (typo-tolerant)
      partialMatch = titleTokens.some(
        (t) => t.startsWith(queryToken) || queryToken.startsWith(t)
      );
    }
    if (partialMatch) {
      score += WEIGHTS.PARTIAL_MATCH;
      matchedTokens.push(queryToken);
      matched = true;
      continue;
    }
    
    if (!matched) {
      unmatchedQueryTokens.push(queryToken);
    }
  }
  
  // CRITICAL RULE: If query has strong tokens but none matched, heavily penalize
  const queryStrongTokens = queryTokens.filter(isStrongToken);
  const queryStrongMatched = queryStrongTokens.filter(t => matchedTokens.includes(t));
  
  if (queryStrongTokens.length > 0 && queryStrongMatched.length === 0) {
    // Query had strong tokens like "m5" but product doesn't have them
    // This is a "related result" at best
    score = Math.min(score, WEIGHTS.WEAK_TOKEN);
  }
  
  // CRITICAL RULE: Weak tokens alone are not enough.
  // "air" in "MacBook Air M4" must not surface "Into Thin Air"; weak
  // tokens may only support a real brand/model/title hit.
  if (strongMatches.length === 0 && weakMatches.length > 0) {
    score = 0;
  }

  // Product-vs-accessory intent: browsing Amazon for "iphone", "ps5", or
  // "dyson" should show the core product first, not "case for...", "charger
  // for...", or "controller for..." rows. If the user explicitly asks for an
  // accessory, lift this penalty so those rows can rank normally.
  const queryWantsAccessory = queryTokens.some((token) => ACCESSORY_HINTS.has(token));
  const queryHasBeautyBrand = queryTokens.some((token) => BEAUTY_BRAND_ALLOWLIST.has(token));
  const titleHasAccessory = titleTokens.some((token) => ACCESSORY_HINTS.has(token));
  if (titleHasAccessory && !queryWantsAccessory && !queryHasBeautyBrand) {
    score -= 80;
  }
  
  // CRITICAL RULE: Dimensional incompatibility = related only
  // A 14" is NEVER an acceptable substitute for 16"
  const dimensionallyCompatible = dimCheck.compatible;
  
  // Determine match quality
  let matchQuality: SearchScoreResult['matchQuality'];
  if (score >= WEIGHTS.EXACT_MODEL) {
    matchQuality = 'exact';
  } else if (strongMatches.length > 0 && score >= WEIGHTS.STRONG_TOKEN) {
    matchQuality = 'strong';
  } else if (matchedTokens.length > 0 && score >= WEIGHTS.WEAK_TOKEN * 2) {
    matchQuality = 'partial';
  } else if (matchedTokens.length > 0) {
    matchQuality = 'weak';
  } else {
    matchQuality = 'none';
  }
  
  // Is this just a "related" result?
  const isRelatedOnly = 
    !dimensionallyCompatible ||  // Dimensional mismatch = related only
    (queryStrongTokens.length > 0 && queryStrongMatched.length === 0) ||
    (matchQuality === 'weak' && strongMatches.length === 0);
  
  return {
    score,
    matchedTokens,
    unmatchedQueryTokens,
    strongMatches,
    weakMatches,
    isRelatedOnly,
    matchQuality,
    dimensionallyCompatible,
    dimensionalConflicts: dimCheck.conflicts,
    queryDimensions,
    productDimensions,
  };
}

/**
 * Search and rank products by relevance
 * 
 * Returns products sorted by search score (descending).
 * Price/availability is NOT considered in ranking.
 */
export function searchProducts<T extends { 
  canonicalTitle: string; 
  brand?: string | null;
  modelReference?: string | null;
}>(
  query: string,
  products: T[]
): Array<{ product: T; searchResult: SearchScoreResult }> {
  const queryTokens = normalizeQuery(query);
  
  if (queryTokens.length === 0) {
    return products.map(product => ({
      product,
      searchResult: {
        score: 0,
        matchedTokens: [],
        unmatchedQueryTokens: [],
        strongMatches: [],
        weakMatches: [],
        isRelatedOnly: true,
        matchQuality: 'none' as const,
        dimensionallyCompatible: true,
        dimensionalConflicts: [],
        queryDimensions: {},
        productDimensions: extractDimensions(product.canonicalTitle),
      },
    }));
  }
  
  const results = products.map(product => ({
    product,
    searchResult: calculateSearchScore(
      queryTokens,
      product.canonicalTitle,
      product.brand,
      product.modelReference,
      query  // Pass original query for dimension extraction
    ),
  }));
  
  // Sort by:
  // 1. Dimensional compatibility (compatible first)
  // 2. Score descending
  results.sort((a, b) => {
    // Dimensionally compatible products first
    if (a.searchResult.dimensionallyCompatible && !b.searchResult.dimensionallyCompatible) return -1;
    if (!a.searchResult.dimensionallyCompatible && b.searchResult.dimensionallyCompatible) return 1;
    // Then by score
    return b.searchResult.score - a.searchResult.score;
  });
  
  return results;
}

/**
 * Filter to only relevant results (score > 0 and not just related)
 */
export function filterRelevantResults<T>(
  results: Array<{ product: T; searchResult: SearchScoreResult }>,
  includeRelated: boolean = false
): Array<{ product: T; searchResult: SearchScoreResult }> {
  return results.filter(r => {
    if (r.searchResult.score <= 0) return false;
    if (!includeRelated && r.searchResult.isRelatedOnly) return false;
    return true;
  });
}

/**
 * Get match quality label for UI
 */
export function getMatchQualityLabel(result: SearchScoreResult): string | null {
  // Dimensional mismatch is the most important to communicate
  if (!result.dimensionallyCompatible) {
    return 'Different variant';
  }
  if (result.isRelatedOnly) return 'Related result';
  if (result.matchQuality === 'weak') return 'Partial match';
  return null;
}

/**
 * Check if query has dimensional constraints
 */
export function queryHasDimensions(query: string): boolean {
  const dims = extractDimensions(query);
  return !!(dims.screenSize || dims.storageGB || dims.ramGB);
}

/**
 * Get dimension mismatch message for UI
 */
export function getDimensionMismatchMessage(result: SearchScoreResult): string | null {
  if (result.dimensionalConflicts.length === 0) return null;
  
  const conflict = result.dimensionalConflicts[0];
  
  if (conflict.includes('screen_size')) {
    const querySize = result.queryDimensions.screenSize;
    const productSize = result.productDimensions.screenSize;
    return `This is a ${productSize}" model (you searched for ${querySize}")`;
  }
  
  if (conflict.includes('storage')) {
    const queryGB = result.queryDimensions.storageGB;
    const productGB = result.productDimensions.storageGB;
    return `This has ${productGB}GB storage (you searched for ${queryGB}GB)`;
  }
  
  if (conflict.includes('ram')) {
    const queryGB = result.queryDimensions.ramGB;
    const productGB = result.productDimensions.ramGB;
    return `This has ${productGB}GB RAM (you searched for ${queryGB}GB)`;
  }
  
  return 'Different specifications';
}
