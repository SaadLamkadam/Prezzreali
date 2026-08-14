/**
 * GENERIC QUERY DETECTION
 *
 * Purpose: Identify if a user's search is for a generic product category (e.g., "iphone")
 * vs. a specific model (e.g., "iPhone 15 Pro")
 *
 * This determines the UX flow:
 * - Generic → Exploration (discovery, no prices)
 * - Specific → Comparison (resolver, full details)
 */

/**
 * Generic product keywords/brands that trigger Discovery mode
 * These are brand/category searches that REQUIRE model selection before comparison
 */
const GENERIC_BRAND_KEYWORDS = new Set([
  // Apple
  'iphone',
  'ipad',
  'ipod',
  'mac',
  'macbook',
  'airpods',
  'apple watch',
  'applewatch',

  // Samsung
  'samsung',
  'galaxy',
  'galaxy s',
  'galaxy z',

  // Google
  'pixel',
  'google pixel',
  'nest',

  // Microsoft
  'surface',
  'xbox',

  // Amazon
  'echo',
  'kindle',
  'fire tablet',

  // Other brands
  'sony',
  'lg',
  'dell',
  'hp',
  'lenovo',
  'asus',
  'nvidia',
  'amd',
]);

/**
 * Specific model identifiers that trigger Comparison mode
 * These patterns indicate the user has decided on a specific product
 */
const SPECIFIC_MODEL_PATTERNS = [
  /iphone\s+\d+(?:\s+(?:pro|max|plus|mini|se))?/i,
  /ipad\s+(?:pro|air|mini|gen)\s+\d+/i,
  /macbook\s+(?:pro|air)\s+\d+/i,
  /galaxy\s+s\d+/i,
  /pixel\s+\d+(?:\s+pro)?/i,
  /surface\s+(?:pro|laptop|go)\s+\d+/i,
  /airpods\s+(?:pro|max|\d+)/i,
];

/**
 * Detect if a query is generic (brand/category) or specific (model)
 *
 * @param query - User's search input
 * @returns Object with:
 *   - isGeneric: true if generic query detected
 *   - brand: detected brand name (if generic)
 *   - reason: explanation of classification
 */
export interface GenericQueryDetection {
  isGeneric: boolean;
  brand: string | null;
  reason: string;
}

export function isGenericQuery(query: string): GenericQueryDetection {
  const normalized = query.trim().toLowerCase();

  if (!normalized) {
    return {
      isGeneric: false,
      brand: null,
      reason: 'Empty query',
    };
  }

  // Check if query matches a specific model pattern
  for (const pattern of SPECIFIC_MODEL_PATTERNS) {
    if (pattern.test(normalized)) {
      return {
        isGeneric: false,
        brand: null,
        reason: 'Specific model pattern detected',
      };
    }
  }

  // Check if query contains generic brand keywords
  for (const keyword of GENERIC_BRAND_KEYWORDS) {
    if (normalized.includes(keyword)) {
      // Make sure it's not a specific model that was missed
      const hasSpecificQualifier = /\d+(?:\s+(?:pro|max|plus|mini|se|gen|air))?|\d{4}/.test(normalized);

      // Special case: "iphone" or "iphone 15" alone is generic
      // But "iPhone 15 Pro" is specific (caught above)
      if (!hasSpecificQualifier || keyword === 'iphone' || keyword === 'macbook' || keyword === 'ipad') {
        return {
          isGeneric: true,
          brand: keyword.charAt(0).toUpperCase() + keyword.slice(1),
          reason: `Generic brand/category search for "${keyword}"`,
        };
      }
    }
  }

  return {
    isGeneric: false,
    brand: null,
    reason: 'Not recognized as generic query',
  };
}

/**
 * Extract the primary brand from a query
 * Used for UI messaging like "Browsing iPhone models"
 */
export function extractBrand(query: string): string {
  const { brand } = isGenericQuery(query);
  return brand || 'Products';
}

/**
 * Get user-friendly messaging for exploration UI
 *
 * @param brand - Product brand/category (e.g., "iPhone")
 * @returns Tuple of [message, subtext]
 */
export function getExplorationMessage(brand: string): [string, string] {
  const messages: Record<string, [string, string]> = {
    'Iphone': [
      'Browsing iPhone models',
      "We're exploring Amazon marketplaces to find available iPhone models. Select a model below to compare base prices across Amazon DE, IT, FR and ES.",
    ],
    'Ipad': [
      'Browsing iPad models',
      "We're exploring Amazon marketplaces to find available iPad models. Select a model below to compare base prices across Amazon DE, IT, FR and ES.",
    ],
    'Macbook': [
      'Browsing MacBook models',
      "We're exploring Amazon marketplaces to find available MacBook models. Select a model below to compare base prices across Amazon DE, IT, FR and ES.",
    ],
    'Airpods': [
      'Browsing AirPods models',
      "We're exploring Amazon marketplaces to find available AirPods models. Select a model below to compare base prices across Amazon DE, IT, FR and ES.",
    ],
    'Galaxy': [
      'Browsing Galaxy models',
      "We're exploring Amazon marketplaces to find available Galaxy models. Select a model below to compare base prices across Amazon DE, IT, FR and ES.",
    ],
    'Pixel': [
      'Browsing Pixel models',
      "We're exploring Amazon marketplaces to find available Pixel models. Select a model below to compare base prices across Amazon DE, IT, FR and ES.",
    ],
    'Surface': [
      'Browsing Surface models',
      "We're exploring Amazon marketplaces to find available Surface models. Select a model below to compare base prices across Amazon DE, IT, FR and ES.",
    ],
  };

  return messages[brand] || [
    `Browsing ${brand} models`,
    `We're exploring Amazon marketplaces to find available ${brand} models. Select a model below to compare base prices across Amazon DE, IT, FR and ES.`,
  ];
}

/**
 * Get transition message when user selects a model
 *
 * @param model - Selected model name (e.g., "iPhone 15 Pro")
 * @returns Message text
 */
export function getTransitionMessage(model: string): string {
  return `Checking availability and prices for ${model}\n\nWe're now verifying which Amazon marketplaces can deliver this model to Malta.`;
}
