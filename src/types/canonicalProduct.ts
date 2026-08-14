/**
 * Canonical Product Types
 * 
 * FUNDAMENTAL RULE: ASIN ≠ Product Identity
 * 
 * A canonical product is the "real world" product.
 * Marketplace variants are ASIN-specific manifestations.
 */

import { Marketplace, AvailabilityStatus } from './product';

/**
 * The real product identity, independent of Amazon
 */
export interface CanonicalProduct {
  id: string;
  normalizedTitle: string;
  brand: string | null;
  modelReference: string | null;
  category: string | null;
  keyAttributes: Record<string, string>;
  keyAttributesHash: string;
  canonicalImage: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Marketplace-specific variant (tied to an ASIN)
 */
export interface MarketplaceVariant {
  id: string;
  canonicalProductId: string;
  marketplace: Marketplace;
  asin: string;
  title: string;
  image: string | null;
  matchConfidence: number; // 0.00 to 1.00
  matchMethod: 'exact' | 'scored' | 'manual';
  verifiedBy: string | null;
  verifiedAt: Date | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Pending match requiring admin review
 */
export interface PendingProductMatch {
  id: string;
  sourceVariantId: string;
  targetAsin: string;
  targetMarketplace: Marketplace;
  targetTitle: string;
  matchScore: number;
  matchDetails: {
    titleSimilarity: number;
    brandMatch: number;
    attributesMatch: number;
    warnings: string[];
  };
  status: 'pending' | 'approved' | 'rejected';
  reviewedBy: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
}

/**
 * Product with all its marketplace variants
 */
export interface ProductWithVariants {
  canonical: CanonicalProduct;
  variants: MarketplaceVariant[];
  /** Marketplaces where no variant exists */
  missingMarketplaces: Marketplace[];
}

/**
 * Match decision thresholds (constitutional rules)
 */
export const MATCH_THRESHOLDS = {
  /** Score >= 0.90: Automatic mapping allowed */
  AUTO_MATCH: 0.90,
  /** Score 0.75-0.89: Requires admin review */
  NEEDS_REVIEW: 0.75,
  /** Score < 0.75: Products are distinct */
} as const;

/**
 * Check if a score allows automatic matching
 */
export function canAutoMatch(score: number): boolean {
  return score >= MATCH_THRESHOLDS.AUTO_MATCH;
}

/**
 * Check if a score requires admin review
 */
export function needsReview(score: number): boolean {
  return score >= MATCH_THRESHOLDS.NEEDS_REVIEW && score < MATCH_THRESHOLDS.AUTO_MATCH;
}

/**
 * Check if products should be considered distinct
 */
export function areDistinct(score: number): boolean {
  return score < MATCH_THRESHOLDS.NEEDS_REVIEW;
}

/**
 * UI label for missing marketplace
 */
export const MISSING_MARKETPLACE_LABELS: Record<Marketplace, string> = {
  DE: 'Not listed on Amazon.de',
  IT: 'Not listed on Amazon.it',
  FR: 'Not listed on Amazon.fr',
  ES: 'Not listed on Amazon.es',
};

/**
 * Tooltip for potentially equivalent product
 */
export const EQUIVALENT_MAYBE_TOOLTIP = 
  'An equivalent product may exist on this marketplace, but has not been confirmed.';
