/**
 * Malta shipping restrictions — categories that Amazon EU marketplaces
 * (DE / IT / FR / ES) will not ship to Malta due to dangerous-goods
 * carrier restrictions or licensing.
 *
 * When a query matches one of these categories we short-circuit the futile
 * "Confirming Malta delivery" loop and tell the user up front. Saves time,
 * sets honest expectations, and pushes them toward a local Malta retailer.
 *
 * Source: real-world Amazon EU "Sorry, this item can't be shipped to your
 * selected address" patterns + IATA dangerous-goods rules for air freight
 * (Malta is an island — most cross-border parcels travel by air).
 */

export type RestrictedCategory =
  | 'lithium-power-bank'
  | 'lithium-battery'
  | 'aerosol'
  | 'perfume-alcohol'
  | 'lighter-match'
  | 'flammable-liquid'
  | 'weapon-knife'
  | 'oversized-furniture'
  | 'large-appliance';

export interface MaltaShippingRestriction {
  category: RestrictedCategory;
  label: string;
  reason: string;
  /** What the user can realistically do instead. */
  suggestion: string;
}

interface CategoryRule {
  category: RestrictedCategory;
  label: string;
  reason: string;
  suggestion: string;
  /** Lowercase substrings — a hit on any one flags the query. */
  keywords: string[];
  /** Optional negative keywords that disqualify a match (e.g. "battery operated toy"). */
  excludeKeywords?: string[];
}

const RULES: CategoryRule[] = [
  {
    category: 'lithium-power-bank',
    label: 'Power banks & portable chargers',
    reason:
      'Lithium-ion power banks are restricted as dangerous goods on the air freight routes Amazon uses to ship to Malta.',
    suggestion: 'Buy locally in Malta — Scan, Forestals, and PC Land usually stock the same Anker / Xiaomi models.',
    keywords: [
      'power bank',
      'powerbank',
      'portable charger',
      'portable battery',
      'external battery pack',
      'pocket charger',
      'mah charger',
      'mah battery',
    ],
  },
  {
    category: 'lithium-battery',
    label: 'Loose lithium batteries',
    reason:
      'Loose lithium-ion / lithium-polymer cells are forbidden on passenger aircraft, which blocks all Amazon EU shipments to Malta.',
    suggestion: 'Look for the same cells at a local Malta electronics shop.',
    keywords: [
      'lithium battery',
      'li-ion battery',
      'li-po battery',
      'lipo battery',
      'lithium ion battery',
      '18650',
      '21700',
      '14500 battery',
      'cr123a battery',
    ],
    // "battery-operated" toys / smoke alarms with sealed cells DO ship.
    excludeKeywords: ['battery operated', 'battery-operated', 'aa battery', 'aaa battery'],
  },
  {
    category: 'aerosol',
    label: 'Aerosols & pressurised sprays',
    reason:
      'Pressurised aerosol cans (deodorant, hairspray, dry shampoo, spray paint) are restricted on cross-border air freight to Malta.',
    suggestion: 'Pick these up at any Malta supermarket or pharmacy — usually cheaper anyway.',
    // Keep generic terms ('deodorant', 'antiperspirant') AND the brand
    // names that are >90% aerosol in Amazon EU search. Missed brands cost
    // a futile verification loop; over-flagging a roll-on costs trust, so
    // any brand on this list must NOT also have a major roll-on/stick
    // variant under the same brand name.
    keywords: [
      'aerosol',
      'spray paint',
      'spray-paint',
      'hair spray',
      'hairspray',
      'dry shampoo',
      'shaving foam',
      'shave foam',
      'deodorant',
      'antiperspirant',
      'anti-perspirant',
      'body spray',
      'bodyspray',
      'air freshener spray',
      'wd-40',
      'wd40',
      'compressed air',
      'duster spray',
      // High-volume aerosol brands. Each verified to be predominantly
      // pressurised on Amazon EU listings (Aug 2025 spot-check).
      'axe',
      'rexona',
      'old spice',
      'lynx',
      'sure for men',
      'sure women',
      'right guard',
      'dove deodorant',
      'dove men',
      'nivea spray',
    ],
    // Roll-on / stick / crystal variants are NOT pressurised. If the query
    // mentions any of these, suppress the aerosol flag — the user is
    // explicitly searching for a non-aerosol form factor.
    excludeKeywords: [
      'roll on',
      'roll-on',
      'rollon',
      'stick deodorant',
      'deodorant stick',
      'crystal deodorant',
      'solid stick',
    ],
  },
  {
    category: 'perfume-alcohol',
    label: 'Perfumes & alcohol-based fragrances',
    reason:
      'Eau de parfum / eau de toilette are flammable liquids — Amazon EU blocks shipment to Malta on most listings.',
    suggestion: 'Try Franks, The Body Shop Malta, or duty-free at MLA.',
    keywords: [
      'eau de parfum',
      'eau de toilette',
      'eau-de-parfum',
      'eau-de-toilette',
      'edp 100ml',
      'edt 100ml',
      'aftershave',
      'cologne 100ml',
      'cologne 50ml',
      'perfume 100ml',
      'perfume 50ml',
    ],
  },
  {
    category: 'lighter-match',
    label: 'Lighters, matches & fuel',
    reason: 'Filled lighters, matches, and lighter fuel are flammable goods that cannot be air-freighted to Malta.',
    suggestion: 'Available at any Malta tobacconist or hardware shop.',
    keywords: [
      'zippo lighter',
      'jet lighter',
      'butane lighter',
      'lighter fluid',
      'lighter fuel',
      'butane refill',
      'matches box',
      'firelighter',
      'fire starter',
    ],
  },
  {
    category: 'flammable-liquid',
    label: 'Flammable liquids & solvents',
    reason: 'Solvents, alcohol-based cleaners, fuels, and paints are restricted dangerous goods for shipments to Malta.',
    suggestion: 'Try a local Malta hardware store — Vivian, Pavi DIY, or similar.',
    keywords: [
      'paint thinner',
      'white spirit',
      'acetone',
      'isopropyl alcohol',
      'denatured alcohol',
      'lighter fluid',
      'petrol additive',
      'engine cleaner spray',
    ],
  },
  {
    category: 'weapon-knife',
    label: 'Knives, blades & weapons',
    reason: 'Bladed weapons and many tactical knives cannot be imported into Malta without a licence.',
    suggestion: 'A licensed Malta retailer is the only legal route.',
    keywords: [
      'switchblade',
      'flick knife',
      'butterfly knife',
      'balisong',
      'tactical knife',
      'combat knife',
      'throwing knife',
      'pepper spray',
      'taser',
      'stun gun',
    ],
  },
  {
    category: 'oversized-furniture',
    label: 'Large furniture',
    reason:
      'Bulky furniture (mattresses, sofas, beds, wardrobes) exceeds the size and weight limits Amazon uses for shipments to Malta. These items almost never deliver here from EU marketplaces.',
    suggestion:
      'Try HomeValue, Comfort Solutions, or Vivendo in Malta — local furniture retailers often match or beat EU prices once you factor in shipping.',
    keywords: [
      'mattress',
      'sofa',
      'couch',
      'sectional sofa',
      'corner sofa',
      'sofa bed',
      'bed frame',
      'bed base',
      'divan bed',
      'king size bed',
      'queen size bed',
      'double bed',
      'wardrobe',
      'large wardrobe',
      'sliding door wardrobe',
      'chest of drawers',
      'bedside table set',
      'dining table set',
      'dining chair set',
      'bookcase large',
      'garden furniture set',
      'patio set',
      'garden sofa',
      'hot tub',
      'jacuzzi',
      'paddling pool',
      'swimming pool',
      'trampoline large',
      'kids trampoline',
      'shed',
      'garden shed',
    ],
    excludeKeywords: [
      // Small/infant items DO sometimes ship
      'crib mattress',
      'cot mattress',
      'travel cot',
      'moses basket',
      // Accessories rather than the furniture itself
      'mattress cover',
      'mattress topper',
      'mattress protector',
      'sofa cover',
      'sofa throw',
    ],
  },
  {
    category: 'large-appliance',
    label: 'Large household appliances',
    reason:
      'Washing machines, refrigerators, dishwashers, and similar white goods require freight courier delivery that Amazon EU does not offer for Malta addresses.',
    suggestion:
      'Currys Malta (currys.com.mt), Go Technology, or Power Buy Malta stock major appliance brands with local delivery and installation.',
    keywords: [
      'washing machine',
      'washer dryer',
      'tumble dryer',
      'dishwasher',
      'fridge freezer',
      'american fridge',
      'side by side fridge',
      'chest freezer',
      'upright freezer',
      'range cooker',
      'double oven',
      'built-in oven',
      'built in oven',
      'cooker hood',
      'extractor hood',
      'heat pump dryer',
      'integrated fridge',
      'integrated dishwasher',
      'integrated washing machine',
    ],
    excludeKeywords: [
      // Small/countertop appliances DO ship
      'mini fridge',
      'mini-fridge',
      'bar fridge',
      'compact fridge',
      'tabletop dishwasher',
      'countertop dishwasher',
      'portable washing machine',
    ],
  },
];

/**
 * Check whether the user's query targets a category that Amazon EU
 * marketplaces won't ship to Malta. Returns a restriction object the UI
 * can render, or `null` when the query is fine.
 *
 * Matching is intentionally permissive on the keyword side and restrictive
 * on the exclusions side — false positives erode trust faster than false
 * negatives in this product.
 */
export function detectMaltaShippingRestriction(
  query: string
): MaltaShippingRestriction | null {
  if (!query) return null;
  const q = query.toLowerCase().trim();
  if (q.length < 3) return null;

  for (const rule of RULES) {
    if (rule.excludeKeywords?.some((kw) => q.includes(kw))) continue;
    const hit = rule.keywords.some((kw) => q.includes(kw));
    if (hit) {
      return {
        category: rule.category,
        label: rule.label,
        reason: rule.reason,
        suggestion: rule.suggestion,
      };
    }
  }
  return null;
}
