import type { Product } from '@/types/product';
import { extractDimensions, type SearchScoreResult } from '@/lib/searchScoring';

export interface SearchResultLike {
  product: Product;
  searchResult: SearchScoreResult;
}

/**
 * Wrap a list of products into the `{ product, searchResult }` shape the
 * Compare view expects. Used in three places (initial /api/search, catalog
 * ASIN match, /api/search/expand) — extracted to keep them in sync.
 *
 * `score` distinguishes the source: 100 for ASIN-exact, 80 for live
 * /search, 75 for /expand. Matches the legacy inline values.
 */
export function wrapProductsAsResults(
  query: string,
  products: Product[],
  score = 80,
  matchTokens?: string[],
): SearchResultLike[] {
  const tokens = matchTokens ?? query.split(/\s+/).filter(Boolean);
  return products.map((product) => ({
    product,
    searchResult: {
      score,
      matchedTokens: tokens,
      unmatchedQueryTokens: [],
      strongMatches: tokens,
      weakMatches: [],
      isRelatedOnly: false,
      matchQuality: 'exact' as const,
      dimensionallyCompatible: true,
      dimensionalConflicts: [],
      queryDimensions: {},
      productDimensions: extractDimensions(product.canonicalTitle),
    },
  }));
}
