export const MALTA_MARKETPLACE_PROFILES = [
  {
    marketplace: 'DE',
    country: 'Germany',
    domain: 'amazon.de',
    shipsToMalta: true,
    priority: 1,
    typicalDeliveryDays: '7-10',
    currency: '€',
  },
  {
    marketplace: 'IT',
    country: 'Italy',
    domain: 'amazon.it',
    shipsToMalta: true,
    priority: 2,
    typicalDeliveryDays: '5-7',
    currency: '€',
  },
  {
    marketplace: 'FR',
    country: 'France',
    domain: 'amazon.fr',
    shipsToMalta: true,
    priority: 3,
    typicalDeliveryDays: '7-10',
    currency: '€',
  },
  {
    marketplace: 'ES',
    country: 'Spain',
    domain: 'amazon.es',
    shipsToMalta: true,
    priority: 4,
    typicalDeliveryDays: '7-10',
    currency: '€',
  },
];

export const MALTA_RESTRICTED_CATEGORIES = [
  'standalone-battery',
  'lithium-power-bank',
  'lithium-battery',
  'aerosol',
  'perfume-alcohol',
  'lighter-match',
  'flammable-liquid',
  'weapon-knife',
];

// Matches standalone battery product titles (AA, AAA, 9V, coin cells, etc.)
// Used in search result filtering to suppress non-shippable battery listings.
export const BATTERY_PRODUCT_RE =
  /\b(?:aa|aaa|c|d|9v|9-?volt|a23|a27|lr\d{2,3}|cr\d{4}|cr\d{3}a?|sr\d{3,4}|2cr5|cr-v3)\s+(?:batter(?:y|ies)|alkaline|rechargeable)\b|\b(?:alkaline|nimh|ni-mh|nicd|ni-cd|zinc|lithium)\s+batter(?:y|ies)\b|\bbatterie[sn]?\s+(?:aa|aaa|alkaline|rechargeable)\b|^(?:batteries|batterie[sn]?|pile[s]?|baterías?)\s/i;

// If the query explicitly asks for batteries, skip the filter.
export const BATTERY_QUERY_RE =
  /\b(?:batter(?:y|ies)|pile[s]?|batterie[sn]?|baterías?|duracell|energizer|varta|aa\s+batter|aaa\s+batter|rechargeable\s+batter)\b/i;
