import { Marketplace, ProductCondition } from './product';

export const ALL_CONDITIONS: ProductCondition[] = [
  'new',
  'refurbished',
  'renewed',
  'used',
  'open-box',
];

/**
 * i18n key suffixes for condition labels, keyed by enum value.
 * The actual translated string lives at `condition.<value>` in each locale.
 */
export const CONDITION_LABEL_KEYS: Record<ProductCondition, string> = {
  'new': 'condition.new',
  'refurbished': 'condition.refurbished',
  'renewed': 'condition.renewed',
  'used': 'condition.used',
  'open-box': 'condition.openBox',
};

export type SortOption =
  | 'best-deal'
  | 'lowest-total'
  | 'lowest-item-price'
  | 'freshest-verified'
  | 'malta_first'
  | 'newest';

export interface PriceRange {
  min: number | null;
  max: number | null;
}

export interface SearchFilters {
  sort: SortOption;
  priceRange?: PriceRange;
  marketplaces?: Marketplace[];
  inStockOnly?: boolean;
  freeShippingOnly?: boolean;
  noImportFeeRisk?: boolean;
  /**
   * Allow-list of acceptable conditions. `undefined` means no filtering — every
   * condition surfaces. The search backend already demotes refurbished/used
   * unless the query asked for them, so the UI default stays permissive.
   */
  conditions?: ProductCondition[];
  maltaConfirmedOnly?: boolean;
}

export const DEFAULT_FILTERS: SearchFilters = {
  sort: 'best-deal',
  inStockOnly: true,
  freeShippingOnly: false,
  conditions: undefined,
  maltaConfirmedOnly: false,
};

export const SORT_LABELS: Record<SortOption, string> = {
  'best-deal': 'Best Price',
  'lowest-total': 'Lowest Price',
  'lowest-item-price': 'Lowest Item Price',
  'freshest-verified': 'Freshest',
  'malta_first': 'Priced first',
  'newest': 'Newest',
};
