/**
 * Product Matching Engine
 * 
 * CONSTITUTIONAL RULES:
 * - Score >= 0.90 → Automatic mapping
 * - Score 0.75-0.89 → Proposed mapping, requires admin review
 * - Score < 0.75 → Products are distinct
 * - NEVER auto-map if ambiguous signals present
 * - Prudence > Completeness
 */

import {
  normalizeAmazonTitle,
  extractBrand,
  extractKeyAttributes,
  hasAmbiguousSignals,
} from './titleNormalizer';

/**
 * Match result with full transparency
 */
export interface MatchResult {
  score: number;
  decision: 'auto_match' | 'needs_review' | 'distinct';
  confidence: 'high' | 'medium' | 'low';
  breakdown: {
    titleSimilarity: number;
    brandMatch: number;
    attributesMatch: number;
  };
  warnings: string[];
  canAutoMap: boolean;
}

/**
 * Thresholds (non-negotiable)
 */
const THRESHOLDS = {
  AUTO_MATCH: 0.90,
  REVIEW: 0.75,
} as const;

/**
 * Weights for score calculation
 */
const WEIGHTS = {
  title: 0.50,
  brand: 0.30,
  attributes: 0.20,
} as const;

/**
 * Calculate Levenshtein distance between two strings
 */
function levenshteinDistance(a: string, b: string): number {
  const matrix: number[][] = [];

  for (let i = 0; i <= b.length; i++) {
    matrix[i] = [i];
  }
  for (let j = 0; j <= a.length; j++) {
    matrix[0][j] = j;
  }

  for (let i = 1; i <= b.length; i++) {
    for (let j = 1; j <= a.length; j++) {
      if (b.charAt(i - 1) === a.charAt(j - 1)) {
        matrix[i][j] = matrix[i - 1][j - 1];
      } else {
        matrix[i][j] = Math.min(
          matrix[i - 1][j - 1] + 1,
          matrix[i][j - 1] + 1,
          matrix[i - 1][j] + 1
        );
      }
    }
  }

  return matrix[b.length][a.length];
}

/**
 * Calculate title similarity (0-1)
 * Uses normalized Levenshtein distance
 */
function calculateTitleSimilarity(title1: string, title2: string): number {
  const norm1 = normalizeAmazonTitle(title1);
  const norm2 = normalizeAmazonTitle(title2);

  if (norm1 === norm2) return 1.0;
  if (norm1.length === 0 || norm2.length === 0) return 0;

  const distance = levenshteinDistance(norm1, norm2);
  const maxLength = Math.max(norm1.length, norm2.length);

  return Math.max(0, 1 - distance / maxLength);
}

/**
 * Calculate brand match (0 or 1)
 */
function calculateBrandMatch(title1: string, title2: string): number {
  const brand1 = extractBrand(title1);
  const brand2 = extractBrand(title2);

  // If neither has a brand, neutral (0.5)
  if (!brand1 && !brand2) return 0.5;

  // If only one has a brand, partial match
  if (!brand1 || !brand2) return 0.3;

  // Exact match
  return brand1 === brand2 ? 1.0 : 0.0;
}

/**
 * Calculate attributes match (0, 0.5, or 1)
 */
function calculateAttributesMatch(title1: string, title2: string): number {
  const attrs1 = extractKeyAttributes(title1);
  const attrs2 = extractKeyAttributes(title2);

  const keys1 = Object.keys(attrs1);
  const keys2 = Object.keys(attrs2);

  // No attributes to compare
  if (keys1.length === 0 && keys2.length === 0) return 0.5;

  const allKeys = new Set([...keys1, ...keys2]);
  let matches = 0;
  let mismatches = 0;

  for (const key of allKeys) {
    if (attrs1[key] && attrs2[key]) {
      if (attrs1[key] === attrs2[key]) {
        matches++;
      } else {
        mismatches++;
      }
    }
  }

  // Hard mismatch on key attributes
  if (mismatches > 0) return 0;

  // Partial match
  if (matches > 0 && matches < allKeys.size) return 0.5;

  // Full match
  return matches > 0 ? 1.0 : 0.5;
}

/**
 * MAIN: Compare two products and determine if they match
 * 
 * This is the core matching function.
 * Returns a transparent, auditable result.
 */
export function compareProducts(
  title1: string,
  title2: string
): MatchResult {
  const warnings: string[] = [];

  // Check for ambiguous signals (blocks auto-mapping)
  const hasAmbiguous1 = hasAmbiguousSignals(title1);
  const hasAmbiguous2 = hasAmbiguousSignals(title2);

  if (hasAmbiguous1 || hasAmbiguous2) {
    warnings.push('Ambiguous terms detected (compatible/replacement/generic)');
  }

  // Calculate component scores
  const titleSimilarity = calculateTitleSimilarity(title1, title2);
  const brandMatch = calculateBrandMatch(title1, title2);
  const attributesMatch = calculateAttributesMatch(title1, title2);

  // Weighted score
  const score = 
    titleSimilarity * WEIGHTS.title +
    brandMatch * WEIGHTS.brand +
    attributesMatch * WEIGHTS.attributes;

  // Add warnings for low component scores
  if (titleSimilarity < 0.7) {
    warnings.push('Title similarity is low');
  }
  if (brandMatch === 0) {
    warnings.push('Brand mismatch detected');
  }
  if (attributesMatch === 0) {
    warnings.push('Key attributes mismatch (capacity/dimensions differ)');
  }

  // Determine decision
  let decision: MatchResult['decision'];
  let confidence: MatchResult['confidence'];

  if (score >= THRESHOLDS.AUTO_MATCH) {
    decision = 'auto_match';
    confidence = 'high';
  } else if (score >= THRESHOLDS.REVIEW) {
    decision = 'needs_review';
    confidence = 'medium';
  } else {
    decision = 'distinct';
    confidence = 'low';
  }

  // Override: ambiguous signals block auto-mapping
  const canAutoMap = decision === 'auto_match' && 
                     !hasAmbiguous1 && 
                     !hasAmbiguous2 &&
                     attributesMatch > 0;

  if (decision === 'auto_match' && !canAutoMap) {
    decision = 'needs_review';
    confidence = 'medium';
    warnings.push('Auto-mapping blocked due to ambiguity or attribute concerns');
  }

  return {
    score: Math.round(score * 100) / 100,
    decision,
    confidence,
    breakdown: {
      titleSimilarity: Math.round(titleSimilarity * 100) / 100,
      brandMatch: Math.round(brandMatch * 100) / 100,
      attributesMatch: Math.round(attributesMatch * 100) / 100,
    },
    warnings,
    canAutoMap,
  };
}

/**
 * Batch compare a source product against multiple candidates
 * Returns candidates sorted by score (descending)
 */
export function findBestMatches(
  sourceTitle: string,
  candidates: Array<{ id: string; title: string; marketplace: string; asin: string }>
): Array<{ candidate: typeof candidates[0]; result: MatchResult }> {
  return candidates
    .map(candidate => ({
      candidate,
      result: compareProducts(sourceTitle, candidate.title),
    }))
    .sort((a, b) => b.result.score - a.result.score);
}

/**
 * Check if a match can be automatically accepted
 */
export function canAcceptAutomatically(result: MatchResult): boolean {
  return result.canAutoMap && result.decision === 'auto_match';
}

/**
 * Check if a match needs admin review
 */
export function needsAdminReview(result: MatchResult): boolean {
  return result.decision === 'needs_review' || 
         (result.decision === 'auto_match' && !result.canAutoMap);
}
