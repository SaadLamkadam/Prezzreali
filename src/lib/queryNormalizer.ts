/**
 * Minimal frontend counterpart to backend/src/utils/queryNormalizer.js.
 *
 * Only exposes the intent classification and title-compatibility guard needed
 * by the Compare page catalog fallback. Full synonym expansion and MongoDB
 * query building lives in the backend module.
 */

export const PRODUCT_INTENT = {
  TELEVISION: 'television',
  PHONE: 'phone',
  LAPTOP: 'laptop',
  COMPUTER: 'computer',
  MONITOR: 'monitor',
  TABLET: 'tablet',
  HEADPHONES: 'headphones',
  CAMERA: 'camera',
  GAMING: 'gaming',
  APPLIANCE: 'appliance',
  GROCERY: 'grocery',
  HOUSEHOLD: 'household',
  BEAUTY: 'beauty',
  CLOTHING: 'clothing',
  SPORTS: 'sports',
  UNKNOWN: 'unknown',
} as const;

export type ProductIntent = typeof PRODUCT_INTENT[keyof typeof PRODUCT_INTENT];

const INTENT_TOKENS: Record<ProductIntent, string[]> = {
  television: ['tv', 'television', 'fernseher', 'televisore', 'televiseur',
    'téléviseur', 'televisor', 'telly', 'oled', 'qled', 'smart-tv'],
  phone: ['phone', 'smartphone', 'handy', 'mobile', 'celular', 'téléphone'],
  laptop: ['laptop', 'notebook', 'portatile', 'portátil'],
  computer: ['computer', 'pc', 'desktop', 'tower'],
  monitor: ['monitor', 'bildschirm', 'écran', 'schermo', 'pantalla'],
  tablet: ['tablet', 'ipad'],
  headphones: ['headphones', 'headset', 'kopfhörer', 'casque', 'earbuds', 'earphones'],
  camera: ['camera', 'kamera'],
  gaming: ['gaming', 'console', 'playstation', 'xbox', 'nintendo'],
  appliance: ['washing machine', 'waschmaschine', 'fridge', 'refrigerator', 'kühlschrank'],
  grocery: ['milk', 'bread', 'pasta', 'rice', 'coffee', 'flour'],
  household: ['detergent', 'waschmittel'],
  beauty: [],
  clothing: [],
  sports: [],
  unknown: [],
};

const INTENT_PRIORITY: ProductIntent[] = [
  PRODUCT_INTENT.TELEVISION,
  PRODUCT_INTENT.PHONE,
  PRODUCT_INTENT.LAPTOP,
  PRODUCT_INTENT.COMPUTER,
  PRODUCT_INTENT.MONITOR,
  PRODUCT_INTENT.TABLET,
  PRODUCT_INTENT.HEADPHONES,
  PRODUCT_INTENT.CAMERA,
  PRODUCT_INTENT.GAMING,
  PRODUCT_INTENT.APPLIANCE,
  PRODUCT_INTENT.GROCERY,
  PRODUCT_INTENT.HOUSEHOLD,
  PRODUCT_INTENT.BEAUTY,
  PRODUCT_INTENT.CLOTHING,
  PRODUCT_INTENT.SPORTS,
];

/**
 * Classify the primary product intent from a raw query string.
 */
export function classifyQueryIntent(raw: string): ProductIntent {
  const normalized = raw.toLowerCase().trim();
  const tokens = normalized.split(/\s+/);

  for (const intent of INTENT_PRIORITY) {
    const triggers = INTENT_TOKENS[intent];
    if (triggers.some((t) => tokens.includes(t))) {
      return intent;
    }
  }
  return PRODUCT_INTENT.UNKNOWN;
}

const EXCLUSION_RULES: Partial<Record<ProductIntent, {
  patterns: RegExp[];
  overridePatterns: RegExp[];
}>> = {
  [PRODUCT_INTENT.TELEVISION]: {
    patterns: [
      /\bgalaxy\s+[az]\d/i, /\bgalaxy\s+[sz]\d/i, /\biphone\b/i,
      /\bsmartphone\b/i, /\bhandy\b/i, /\bwatch\b/i, /\btablet\b/i,
      /\bbuds\b/i, /\bearbuds\b/i,
    ],
    overridePatterns: [
      /\btv\b/i, /\bfernseher\b/i, /\btelevisore\b/i,
      /\btelevisor\b/i, /\boled\b/i, /\bqled\b/i, /\bsmart tv\b/i,
    ],
  },
  [PRODUCT_INTENT.PHONE]: {
    patterns: [/\bfernseher\b/i, /\btelevisore\b/i, /\btv\b/i, /\bmonitor\b/i],
    overridePatterns: [/\bphone\b/i, /\bsmartphone\b/i],
  },
};

/**
 * Returns true when the product title is compatible with the inferred search
 * intent. Used to guard the frontend catalog fallback from surfacing wrong
 * product types (e.g. phones for a TV search).
 */
export function isTitleCompatibleWithIntent(
  title: string | null | undefined,
  intent: ProductIntent,
): boolean {
  const lower = (title ?? '').toLowerCase();
  const rule = EXCLUSION_RULES[intent];
  if (!rule) return true;

  const hasConflict = rule.patterns.some((p) => p.test(lower));
  if (!hasConflict) return true;

  const hasOverride = rule.overridePatterns.some((p) => p.test(lower));
  return hasOverride;
}
