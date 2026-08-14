import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ALL_CONDITIONS,
  DEFAULT_FILTERS,
  SearchFilters,
  SortOption,
} from '@/types/filters';
import { Marketplace, ProductCondition } from '@/types/product';

const SORT_VALUES: SortOption[] = [
  'best-deal',
  'lowest-total',
  'lowest-item-price',
  'freshest-verified',
];

const MARKETPLACE_VALUES: Marketplace[] = ['DE', 'IT', 'FR', 'ES'];

const PRESERVED_PARAMS = ['q'] as const;

function decodeFilters(params: URLSearchParams): SearchFilters {
  const sortRaw = params.get('sort');
  const sort: SortOption =
    sortRaw && (SORT_VALUES as string[]).includes(sortRaw)
      ? (sortRaw as SortOption)
      : DEFAULT_FILTERS.sort;

  // inStockOnly defaults to true — encoded only when explicitly disabled.
  const inStockOnly = params.get('stock') === '0' ? false : DEFAULT_FILTERS.inStockOnly;

  const freeShippingOnly = params.get('free') === '1' ? true : DEFAULT_FILTERS.freeShippingOnly;

  const mpRaw = params.get('mp');
  const marketplaces = mpRaw
    ? (mpRaw
        .split(',')
        .map((m) => m.trim().toUpperCase())
        .filter((m): m is Marketplace =>
          (MARKETPLACE_VALUES as string[]).includes(m),
        ) as Marketplace[])
    : undefined;

  const condRaw = params.get('cond');
  const conditions = condRaw
    ? (condRaw
        .split(',')
        .map((c) => c.trim().toLowerCase())
        .filter((c): c is ProductCondition =>
          (ALL_CONDITIONS as string[]).includes(c),
        ) as ProductCondition[])
    : undefined;

  return {
    sort,
    inStockOnly,
    freeShippingOnly,
    marketplaces: marketplaces && marketplaces.length > 0 ? marketplaces : undefined,
    conditions: conditions && conditions.length > 0 ? conditions : undefined,
  };
}

function encodeFilters(filters: SearchFilters, base: URLSearchParams): URLSearchParams {
  const next = new URLSearchParams();

  // Carry over any params we don't own (notably `q`) so toggling a filter
  // never wipes the search query or other unrelated state.
  for (const key of PRESERVED_PARAMS) {
    const value = base.get(key);
    if (value !== null) next.set(key, value);
  }

  if (filters.sort !== DEFAULT_FILTERS.sort) next.set('sort', filters.sort);
  if (filters.inStockOnly === false) next.set('stock', '0');
  if (filters.freeShippingOnly === true) next.set('free', '1');
  if (filters.marketplaces && filters.marketplaces.length > 0) {
    next.set('mp', filters.marketplaces.join(','));
  }
  if (filters.conditions && filters.conditions.length > 0) {
    next.set('cond', filters.conditions.join(','));
  }

  return next;
}

/**
 * URL-canonical filter state for the Compare page.
 *
 * The URL is the source of truth: filters survive reloads, deep-link sharing,
 * and search submissions. Only non-default values are encoded to keep URLs
 * short and shareable.
 */
export function useUrlFilters(): [SearchFilters, (next: SearchFilters) => void] {
  const [searchParams, setSearchParams] = useSearchParams();

  const filters = useMemo(() => decodeFilters(searchParams), [searchParams]);

  const setFilters = useCallback(
    (next: SearchFilters) => {
      setSearchParams(encodeFilters(next, searchParams), { replace: true });
    },
    [searchParams, setSearchParams],
  );

  return [filters, setFilters];
}
