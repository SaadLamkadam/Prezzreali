/**
 * Query normalization, synonym expansion, and product-intent classification.
 *
 * Central registry for search term mapping. Apply this layer before any
 * DB query or scrape so the same normalization is used across the entire
 * search pipeline (catalog match, live scrape, debug route, coverage reporting).
 *
 * Design constraints:
 * - Deterministic, no ML/AI
 * - No product-specific hardcoding (Samsung TV is not special)
 * - Covers all product types, not only electronics
 * - Synonyms are bidirectional: expanding "tv" also handles "fernseher" queries
 * - All keys and values are lowercase, trimmed
 */

// ─── Product intent categories ────────────────────────────────────────────────

export const PRODUCT_INTENT = /** @type {const} */ ({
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
});

// ─── Term synonym registry ────────────────────────────────────────────────────
//
// Map from a normalised input token to all equivalent tokens that could appear
// in a product title. The intent field records which product category the term
// belongs to so callers can classify the search intent alongside expansion.
//
// Entries are keyed by the PRIMARY English/user-facing form. Each entry lists
// the full expansion set including itself so callers can always iterate the
// value without special-casing the key.

export const TERM_REGISTRY = {
  // ── Television ──────────────────────────────────────────────────────────────
  tv: {
    intent: PRODUCT_INTENT.TELEVISION,
    synonyms: ['tv', 'television', 'fernseher', 'televisore', 'televiseur',
      'téléviseur', 'televisor', 'telly', 'smart-tv'],
  },
  television: {
    intent: PRODUCT_INTENT.TELEVISION,
    synonyms: ['tv', 'television', 'fernseher', 'televisore', 'televiseur',
      'téléviseur', 'televisor'],
  },
  fernseher: {
    intent: PRODUCT_INTENT.TELEVISION,
    synonyms: ['tv', 'television', 'fernseher'],
  },
  televisore: {
    intent: PRODUCT_INTENT.TELEVISION,
    synonyms: ['tv', 'television', 'televisore'],
  },
  televiseur: {
    intent: PRODUCT_INTENT.TELEVISION,
    synonyms: ['tv', 'television', 'televiseur'],
  },
  téléviseur: {
    intent: PRODUCT_INTENT.TELEVISION,
    synonyms: ['tv', 'television', 'téléviseur'],
  },
  televisor: {
    intent: PRODUCT_INTENT.TELEVISION,
    synonyms: ['tv', 'television', 'televisor'],
  },
  telly: {
    intent: PRODUCT_INTENT.TELEVISION,
    synonyms: ['tv', 'television', 'telly'],
  },
  oled: {
    intent: PRODUCT_INTENT.TELEVISION,
    synonyms: ['oled', 'tv', 'television'],
  },
  qled: {
    intent: PRODUCT_INTENT.TELEVISION,
    synonyms: ['qled', 'tv', 'television'],
  },

  // ── Phone / Mobile ──────────────────────────────────────────────────────────
  phone: {
    intent: PRODUCT_INTENT.PHONE,
    synonyms: ['phone', 'smartphone', 'handy', 'mobile', 'celular', 'téléphone'],
  },
  smartphone: {
    intent: PRODUCT_INTENT.PHONE,
    synonyms: ['smartphone', 'phone', 'handy', 'mobile'],
  },
  handy: {
    intent: PRODUCT_INTENT.PHONE,
    synonyms: ['handy', 'phone', 'smartphone', 'mobile'],
  },
  mobile: {
    intent: PRODUCT_INTENT.PHONE,
    synonyms: ['mobile', 'phone', 'smartphone', 'handy'],
  },

  // ── Phone brands ────────────────────────────────────────────────────────────
  iphone: {
    intent: PRODUCT_INTENT.PHONE,
    synonyms: ['iphone', 'smartphone', 'phone'],
  },
  'galaxy s': {
    intent: PRODUCT_INTENT.PHONE,
    synonyms: ['galaxy s', 'smartphone', 'phone'],
  },
  'galaxy a': {
    intent: PRODUCT_INTENT.PHONE,
    synonyms: ['galaxy a', 'smartphone', 'phone'],
  },
  'pixel phone': {
    intent: PRODUCT_INTENT.PHONE,
    synonyms: ['pixel', 'smartphone', 'phone'],
  },

  // ── Laptop brands ────────────────────────────────────────────────────────────
  macbook: {
    intent: PRODUCT_INTENT.LAPTOP,
    synonyms: ['macbook', 'laptop', 'notebook'],
  },
  chromebook: {
    intent: PRODUCT_INTENT.LAPTOP,
    synonyms: ['chromebook', 'laptop', 'notebook'],
  },
  thinkpad: {
    intent: PRODUCT_INTENT.LAPTOP,
    synonyms: ['thinkpad', 'laptop', 'notebook'],
  },
  ideapad: {
    intent: PRODUCT_INTENT.LAPTOP,
    synonyms: ['ideapad', 'laptop', 'notebook'],
  },

  // ── Tablet brands ────────────────────────────────────────────────────────────
  ipad: {
    intent: PRODUCT_INTENT.TABLET,
    synonyms: ['ipad', 'tablet'],
  },
  'galaxy tab': {
    intent: PRODUCT_INTENT.TABLET,
    synonyms: ['galaxy tab', 'tablet'],
  },
  'fire hd': {
    intent: PRODUCT_INTENT.TABLET,
    synonyms: ['fire hd', 'tablet'],
  },

  // ── Laptop / Notebook ───────────────────────────────────────────────────────
  laptop: {
    intent: PRODUCT_INTENT.LAPTOP,
    synonyms: ['laptop', 'notebook', 'ordinateur portable', 'portatile', 'portátil'],
  },
  notebook: {
    intent: PRODUCT_INTENT.LAPTOP,
    synonyms: ['notebook', 'laptop', 'portatile'],
  },

  // ── Monitor / Display ───────────────────────────────────────────────────────
  monitor: {
    intent: PRODUCT_INTENT.MONITOR,
    synonyms: ['monitor', 'bildschirm', 'écran', 'schermo', 'pantalla'],
  },
  bildschirm: {
    intent: PRODUCT_INTENT.MONITOR,
    synonyms: ['bildschirm', 'monitor'],
  },

  // ── Headphones / Audio ──────────────────────────────────────────────────────
  headphones: {
    intent: PRODUCT_INTENT.HEADPHONES,
    synonyms: ['headphones', 'headset', 'kopfhörer', 'casque', 'cuffie', 'auriculares'],
  },
  kopfhörer: {
    intent: PRODUCT_INTENT.HEADPHONES,
    synonyms: ['kopfhörer', 'headphones', 'headset'],
  },
  earbuds: {
    intent: PRODUCT_INTENT.HEADPHONES,
    synonyms: ['earbuds', 'earphones', 'in-ear', 'écouteurs', 'auricolari'],
  },
  airpods: {
    intent: PRODUCT_INTENT.HEADPHONES,
    synonyms: ['airpods', 'earbuds', 'earphones'],
  },
  buds: {
    intent: PRODUCT_INTENT.HEADPHONES,
    synonyms: ['buds', 'earbuds', 'earphones'],
  },
  'galaxy buds': {
    intent: PRODUCT_INTENT.HEADPHONES,
    synonyms: ['galaxy buds', 'earbuds'],
  },

  // ── Camera ──────────────────────────────────────────────────────────────────
  camera: {
    intent: PRODUCT_INTENT.CAMERA,
    synonyms: ['camera', 'kamera', 'appareil photo', 'fotocamera', 'cámara'],
  },

  // ── Washing machine ─────────────────────────────────────────────────────────
  'washing machine': {
    intent: PRODUCT_INTENT.APPLIANCE,
    synonyms: ['washing machine', 'waschmaschine', 'lavatrice', 'lave-linge', 'lavadora'],
  },
  waschmaschine: {
    intent: PRODUCT_INTENT.APPLIANCE,
    synonyms: ['waschmaschine', 'washing machine', 'lavatrice'],
  },
  lavatrice: {
    intent: PRODUCT_INTENT.APPLIANCE,
    synonyms: ['lavatrice', 'washing machine', 'waschmaschine'],
  },

  // ── Fridge / Refrigerator ───────────────────────────────────────────────────
  fridge: {
    intent: PRODUCT_INTENT.APPLIANCE,
    synonyms: ['fridge', 'refrigerator', 'kühlschrank', 'réfrigérateur', 'frigorifero', 'frigorífico'],
  },
  refrigerator: {
    intent: PRODUCT_INTENT.APPLIANCE,
    synonyms: ['refrigerator', 'fridge', 'kühlschrank', 'réfrigérateur', 'frigorifero'],
  },
  kühlschrank: {
    intent: PRODUCT_INTENT.APPLIANCE,
    synonyms: ['kühlschrank', 'fridge', 'refrigerator'],
  },

  // ── Grocery ─────────────────────────────────────────────────────────────────
  milk: { intent: PRODUCT_INTENT.GROCERY, synonyms: ['milk', 'latte', 'milch', 'lait', 'leche'] },
  bread: { intent: PRODUCT_INTENT.GROCERY, synonyms: ['bread', 'pane', 'brot', 'pain', 'pan'] },
  pasta: { intent: PRODUCT_INTENT.GROCERY, synonyms: ['pasta', 'nudeln', 'pâtes'] },
  rice: { intent: PRODUCT_INTENT.GROCERY, synonyms: ['rice', 'riso', 'reis', 'riz', 'arroz'] },
  coffee: { intent: PRODUCT_INTENT.GROCERY, synonyms: ['coffee', 'caffè', 'kaffee', 'café'] },
  flour: { intent: PRODUCT_INTENT.GROCERY, synonyms: ['flour', 'farina', 'mehl', 'farine', 'harina'] },

  // ── Household ───────────────────────────────────────────────────────────────
  detergent: {
    intent: PRODUCT_INTENT.HOUSEHOLD,
    synonyms: ['detergent', 'waschmittel', 'detersivo', 'lessive', 'detergente'],
  },
};

// ─── Intent trigger sets ──────────────────────────────────────────────────────
//
// Fast lookup: given a token, does it signal a particular intent?
// Built from TERM_REGISTRY so there is a single source of truth.

const INTENT_TRIGGERS = buildIntentTriggers();

function buildIntentTriggers() {
  const map = /** @type {Record<string, Set<string>>} */ ({});
  for (const [key, entry] of Object.entries(TERM_REGISTRY)) {
    const intent = entry.intent;
    if (!map[intent]) map[intent] = new Set();
    map[intent].add(key);
    for (const syn of entry.synonyms) map[intent].add(syn);
  }
  return map;
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Normalize a raw query string:
 * - lowercase
 * - trim
 * - collapse repeated whitespace
 * - strip leading/trailing punctuation
 *
 * @param {string} raw
 * @returns {string}
 */
export function normalizeQueryText(raw) {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Split a normalised query into tokens, filtering stop words and short noise.
 *
 * @param {string} normalized
 * @returns {string[]}
 */
export function tokenizeQuery(normalized) {
  const STOP_WORDS = new Set(['the', 'a', 'an', 'and', 'or', 'for', 'with', 'in', 'of', 'to']);
  return normalized
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

/**
 * For each token, return its synonyms from the registry.
 * Tokens not in the registry return an empty array (no expansion needed).
 *
 * @param {string} token
 * @returns {string[]}
 */
export function synonymsForToken(token) {
  const entry = TERM_REGISTRY[token];
  return entry ? entry.synonyms : [];
}

/**
 * Classify the primary product intent from the query tokens.
 * Returns the first intent found in priority order, or UNKNOWN.
 *
 * Priority: TELEVISION > PHONE > LAPTOP > COMPUTER > MONITOR >
 *   TABLET > HEADPHONES > CAMERA > GAMING > APPLIANCE >
 *   GROCERY > HOUSEHOLD > BEAUTY > CLOTHING > SPORTS
 *
 * @param {string[]} tokens
 * @returns {{ intent: string, confidence: 'high' | 'low' }}
 */
export function classifyQueryIntent(tokens) {
  const PRIORITY = [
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

  for (const intent of PRIORITY) {
    const triggers = INTENT_TRIGGERS[intent];
    if (!triggers) continue;
    const matched = tokens.filter((t) => triggers.has(t));
    if (matched.length > 0) {
      return { intent, confidence: matched.length > 1 ? 'high' : 'low' };
    }
  }

  return { intent: PRODUCT_INTENT.UNKNOWN, confidence: 'low' };
}

/**
 * Full normalisation pipeline: raw query → structured result used by the
 * search route, catalog matcher, debug route, and coverage indicator.
 *
 * @param {string} raw
 * @returns {{
 *   normalized: string,
 *   tokens: string[],
 *   expandedTokens: string[],
 *   intent: string,
 *   intentConfidence: 'high' | 'low',
 *   synonymsApplied: Record<string, string[]>
 * }}
 */
export function normalizeForSearch(raw) {
  const normalized = normalizeQueryText(raw);
  const tokens = tokenizeQuery(normalized);

  const synonymsApplied = /** @type {Record<string, string[]>} */ ({});
  const expandedSet = new Set(tokens);

  for (const tok of tokens) {
    const syns = synonymsForToken(tok);
    if (syns.length > 0) {
      synonymsApplied[tok] = syns;
      for (const s of syns) expandedSet.add(s);
    }
  }

  const { intent, confidence } = classifyQueryIntent(tokens);

  return {
    normalized,
    tokens,
    expandedTokens: [...expandedSet],
    intent,
    intentConfidence: confidence,
    synonymsApplied,
  };
}

/**
 * Build a MongoDB $and condition for catalog search that uses token-AND
 * matching with synonym expansion, instead of a phrase regex.
 *
 * For query "samsung tv":
 *   tokens = ['samsung', 'tv']
 *   synonyms for 'tv' = ['tv', 'television', 'fernseher', 'televisore', ...]
 *   → { $and: [
 *       { canonicalTitle: /samsung/i },
 *       { $or: [{ canonicalTitle: /tv/i }, { canonicalTitle: /television/i }, ...] }
 *     ]}
 *
 * This finds "Samsung GU55 LED Fernseher" even though it contains no phrase "samsung tv".
 *
 * @param {string[]} tokens
 * @param {Record<string, string[]>} synonymsApplied
 * @returns {object}  MongoDB filter fragment
 */
export function buildCatalogTokenQuery(tokens, synonymsApplied) {
  if (tokens.length === 0) return {};

  const conditions = tokens.map((tok) => {
    const syns = synonymsApplied[tok];
    if (syns && syns.length > 1) {
      // Token has synonym expansion: require any of the synonym forms
      return {
        $or: syns.map((s) => ({
          canonicalTitle: new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
        })),
      };
    }
    return {
      canonicalTitle: new RegExp(tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
    };
  });

  return conditions.length === 1 ? conditions[0] : { $and: conditions };
}

// ─── Accessory mismatch filter ────────────────────────────────────────────────
//
// Terms that appear in accessory/mount/holder titles but not in the parent
// product itself. Grouped by language so we catch German/Italian/French
// accessory listings from EU marketplaces.
//
// Rule: if the query intent is a parent product (tv, phone, laptop, …) and
// the query does NOT itself contain an accessory term, these title tokens
// signal a clear category mismatch → exclude.
//
// This is conservative by design. We only exclude when BOTH conditions hold:
//   1. The user did NOT ask for an accessory.
//   2. The title contains a high-confidence accessory marker.

const ACCESSORY_MISMATCH_TOKENS = new Set([
  // EN
  'mount', 'wall mount', 'stand', 'holder', 'bracket', 'case', 'cover',
  'sleeve', 'screen protector', 'protector', 'charger', 'cable', 'adapter',
  'hub', 'dock', 'remote', 'controller', 'gamepad',
  // DE
  'wandhalterung', 'halterung', 'ständer', 'hülle', 'schutzhülle',
  'schutzfolie', 'ladegerät', 'kabel', 'adapter', 'fernbedienung',
  // IT
  'supporto', 'staffa', 'custodia', 'pellicola', 'caricabatterie', 'cavo',
  // FR
  'support', 'coque', 'câble', 'chargeur', 'film protecteur',
  // ES
  'soporte', 'funda', 'cable', 'cargador',
]);

// Parent product intents where accessory mismatch filtering applies.
const ACCESSORY_FILTER_INTENTS = new Set([
  PRODUCT_INTENT.TELEVISION,
  PRODUCT_INTENT.PHONE,
  PRODUCT_INTENT.LAPTOP,
  PRODUCT_INTENT.COMPUTER,
  PRODUCT_INTENT.MONITOR,
  PRODUCT_INTENT.TABLET,
  PRODUCT_INTENT.HEADPHONES,
  PRODUCT_INTENT.CAMERA,
]);

/**
 * Given a list of products and a raw query, remove products whose titles
 * contain clear accessory markers when the query intent is a parent product
 * and the user did not ask for an accessory.
 *
 * Conservative: only filters when intent is recognisable AND query has no
 * accessory term. Returns both the filtered list and the count removed.
 *
 * @param {Array<{canonicalTitle?: string}>} products
 * @param {string} query  raw query string
 * @returns {{ products: Array, filteredCount: number }}
 */
export function filterByQueryIntent(products, query) {
  const { intent, tokens } = normalizeForSearch(query);

  // No-op when intent is ambiguous or not a parent-product category.
  if (!ACCESSORY_FILTER_INTENTS.has(intent)) {
    return { products, filteredCount: 0 };
  }

  // No-op when the user explicitly asked for an accessory.
  const queryWantsAccessory = tokens.some((t) => ACCESSORY_MISMATCH_TOKENS.has(t));
  if (queryWantsAccessory) {
    return { products, filteredCount: 0 };
  }

  const kept = [];
  let filteredCount = 0;

  for (const product of products) {
    const lower = (product.canonicalTitle || '').toLowerCase();
    const hasAccessoryMarker = Array.from(ACCESSORY_MISMATCH_TOKENS).some((token) =>
      lower.includes(token)
    );
    if (hasAccessoryMarker) {
      filteredCount += 1;
    } else {
      kept.push(product);
    }
  }

  return { products: kept, filteredCount };
}

/**
 * Determine whether a product title is compatible with the inferred intent.
 * Used to guard the frontend catalog fallback: a TV search must not surface
 * phones/watches just because they share a brand name.
 *
 * Returns true  → title is compatible with the intent (keep the product)
 * Returns false → title conflicts with the intent (exclude from fallback)
 *
 * Only rejects when there is HIGH confidence in the conflict to avoid false
 * exclusions (a Samsung Smart TV should not be rejected for a "samsung" query
 * without a clear product-type signal).
 *
 * @param {string} title
 * @param {string} intent
 * @returns {boolean}
 */
export function isTitleCompatibleWithIntent(title, intent) {
  const lower = (title || '').toLowerCase();

  // Exclusion rules per intent — token sets that indicate an INCOMPATIBLE type
  const EXCLUSION_PATTERNS = {
    [PRODUCT_INTENT.TELEVISION]: {
      // If searching for a TV, exclude phone/watch/tablet results
      patterns: [/\bgalaxy\s+[az]\d/i, /\bgalaxy\s+[sz]\d/i, /\biphone\b/i,
        /\bsmartphone\b/i, /\bhandy\b/i, /\bwatch\b/i, /\btablet\b/i,
        /\bbuds\b/i, /\bearbuds\b/i],
      // Unless the title also clearly indicates a TV
      overridePatterns: [/\btv\b/i, /\bfernseher\b/i, /\btelevisore\b/i,
        /\btelevisor\b/i, /\boled\b/i, /\bqled\b/i, /\bsmart tv\b/i],
    },
    [PRODUCT_INTENT.PHONE]: {
      // If searching for a phone, exclude TV/monitor results
      patterns: [/\bfernseher\b/i, /\btelevisore\b/i, /\btv\b/i, /\bmonitor\b/i],
      overridePatterns: [/\bphone\b/i, /\bsmartphone\b/i],
    },
    [PRODUCT_INTENT.HEADPHONES]: {
      // If searching for headphones/earbuds/audio, exclude TVs, phones, laptops, appliances
      patterns: [
        /\bfernseher\b/i, /\btelevisore\b/i, /\btelevisor\b/i,
        /\b\d{2,3}\s*zoll\b/i, /\b\d{2,3}\s*inch\b/i, /\b\d{2,3}"\b/i,
        /\boled\b/i, /\bqled\b/i, /\bqned\b/i, /\bnano cell\b/i,
        /\bwaschmaschine\b/i, /\bkühlschrank\b/i, /\bgeschirrspüler\b/i,
        /\blaptop\b/i, /\bnotebook\b/i, /\bipad\b/i,
        /\bstaubsauger\b/i, /\bsaugroboter\b/i,
      ],
      overridePatterns: [
        /\bearbuds\b/i, /\bheadphones\b/i, /\bcasque\b/i, /\bauriculares\b/i,
        /\bkopfhörer\b/i, /\bcuffie\b/i, /\bairpods\b/i, /\bbuds\b/i,
        /\bin-ear\b/i, /\bover-ear\b/i, /\bon-ear\b/i,
      ],
    },
    [PRODUCT_INTENT.LAPTOP]: {
      // If searching for a laptop, exclude TVs, phones, tablets (unless they are 2-in-1)
      patterns: [/\bfernseher\b/i, /\btelevisore\b/i, /\btv\b/i,
        /\biphone\b/i, /\bsmartphone\b/i, /\bgalaxy\s+[sz]\d/i],
      overridePatterns: [/\blaptop\b/i, /\bnotebook\b/i, /\bmacbook\b/i,
        /\bchromebook\b/i, /\b2-in-1\b/i],
    },
    [PRODUCT_INTENT.TABLET]: {
      // If searching for a tablet, exclude TVs, phones
      patterns: [/\bfernseher\b/i, /\btelevisore\b/i, /\btv\b/i,
        /\biphone\b/i, /\bgalaxy\s+[sz]\d/i, /\bsmartphone\b/i],
      overridePatterns: [/\btablet\b/i, /\bipad\b/i, /\bgalaxy\s+tab/i, /\bfire hd\b/i],
    },
    [PRODUCT_INTENT.MONITOR]: {
      // If searching for a monitor, exclude TVs, phones, laptops
      patterns: [/\biphone\b/i, /\bsmartphone\b/i, /\bgalaxy\s+[sz]\d/i,
        /\blaptop\b/i, /\bnotebook\b/i],
      overridePatterns: [/\bmonitor\b/i, /\bdisplay\b/i, /\bildschirm\b/i],
    },
  };

  const rule = EXCLUSION_PATTERNS[intent];
  if (!rule) return true; // No rule for this intent — allow everything

  const hasConflict = rule.patterns.some((p) => p.test(lower));
  if (!hasConflict) return true;

  const hasOverride = rule.overridePatterns.some((p) => p.test(lower));
  return hasOverride; // exclude only if conflict present AND no override
}
