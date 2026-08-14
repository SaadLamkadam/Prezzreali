/**
 * Amazon URL Canonicalization Utility
 * 
 * RULE: Never trust raw Amazon URLs. Only trust ASIN + domain.
 * All URLs must be normalized to canonical form before any operation.
 */

/**
 * URL patterns that indicate a polluted/unreliable Amazon URL.
 * These must NEVER be used directly.
 */
const POLLUTED_URL_PATTERNS = [
  // Auth/session pollution
  'signin',
  'nav_signin',
  'openid',
  'returnTo',
  'redirect',
  'ap/signin',
  'ap/oa',
  'useRedirectOnSuccess',
  'path=',
  // Tracking pollution
  'ref_=',
  'ref=',
  'nav_',
  'ie=',
  'tag=',
  'linkCode=',
  'linkId=',
  // Search/browse pollution
  'keywords=',
  'sr=',
  'qid=',
  'pf_rd_',
  'pd_rd_',
  'smid=',
  's=',
  'crid=',
] as const;

/**
 * Valid Amazon TLDs for supported marketplaces.
 */
const AMAZON_DOMAINS: Record<string, string> = {
  'amazon.de': 'DE',
  'amazon.it': 'IT',
  'amazon.fr': 'FR',
  'amazon.es': 'ES',
  // Also handle www variants
  'www.amazon.de': 'DE',
  'www.amazon.it': 'IT',
  'www.amazon.fr': 'FR',
  'www.amazon.es': 'ES',
};

/**
 * Regex patterns to extract ASIN from Amazon URLs.
 * ASIN is always 10 alphanumeric characters (uppercase letters + digits).
 */
const ASIN_PATTERNS = [
  /\/dp\/([A-Z0-9]{10})(?:\/|$|\?)/i,
  /\/gp\/product\/([A-Z0-9]{10})(?:\/|$|\?)/i,
  /\/gp\/aw\/d\/([A-Z0-9]{10})(?:\/|$|\?)/i,  // Mobile URLs
  /\/exec\/obidos\/ASIN\/([A-Z0-9]{10})(?:\/|$|\?)/i,  // Legacy format
  /\/o\/ASIN\/([A-Z0-9]{10})(?:\/|$|\?)/i,  // Another legacy format
];

export interface CanonicalResult {
  success: boolean;
  asin: string | null;
  marketplace: string | null;
  canonicalUrl: string | null;
  wasCleaned: boolean;
  originalWasPolluted: boolean;
  error: string | null;
}

/**
 * Check if a URL is polluted with auth/tracking parameters.
 */
export function isUrlPolluted(url: string): boolean {
  const urlLower = url.toLowerCase();
  return POLLUTED_URL_PATTERNS.some(pattern => urlLower.includes(pattern.toLowerCase()));
}

/**
 * Extract marketplace from Amazon URL hostname.
 */
export function extractMarketplace(url: string): string | null {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    return AMAZON_DOMAINS[host] || null;
  } catch {
    return null;
  }
}

/**
 * Extract ASIN from any Amazon URL format.
 */
export function extractAsin(url: string): string | null {
  for (const pattern of ASIN_PATTERNS) {
    const match = url.match(pattern);
    if (match && match[1]) {
      return match[1].toUpperCase();
    }
  }
  return null;
}

/**
 * Validate ASIN format.
 * Must be exactly 10 alphanumeric characters.
 */
export function isValidAsin(asin: string): boolean {
  const upper = asin.toUpperCase();
  return /^B[A-Z0-9]{9}$/.test(upper) || /^\d{10}$/.test(upper);
}

/**
 * Build canonical Amazon product URL.
 * This is the ONLY form that should be used for fetching.
 */
export function buildCanonicalUrl(asin: string, marketplace: string): string {
  const domains: Record<string, string> = {
    DE: 'amazon.de',
    IT: 'amazon.it',
    FR: 'amazon.fr',
    ES: 'amazon.es',
  };
  
  const domain = domains[marketplace];
  if (!domain) {
    throw new Error(`Unknown marketplace: ${marketplace}`);
  }
  
  return `https://www.${domain}/dp/${asin.toUpperCase()}`;
}

/**
 * MAIN FUNCTION: Canonicalize any Amazon URL or ASIN input.
 * 
 * Accepts:
 * - Raw Amazon product URL (any format, even polluted)
 * - Direct ASIN (10-char string)
 * 
 * Returns:
 * - Canonical URL for each marketplace
 * - Extracted ASIN
 * - Cleanup status for UI messaging
 */
export function canonicalizeAmazonInput(input: string): CanonicalResult {
  const trimmed = input.trim();
  
  // Case 1: Direct ASIN input
  if (isValidAsin(trimmed)) {
    return {
      success: true,
      asin: trimmed.toUpperCase(),
      marketplace: null, // No marketplace from direct ASIN
      canonicalUrl: null, // Will be built per-marketplace
      wasCleaned: false,
      originalWasPolluted: false,
      error: null,
    };
  }
  
  // Case 2: URL input
  if (trimmed.includes('amazon.')) {
    const originalWasPolluted = isUrlPolluted(trimmed);
    const asin = extractAsin(trimmed);
    const marketplace = extractMarketplace(trimmed);
    
    if (!asin) {
      return {
        success: false,
        asin: null,
        marketplace,
        canonicalUrl: null,
        wasCleaned: false,
        originalWasPolluted,
        error: 'Could not extract ASIN from URL. Please paste a valid Amazon product link.',
      };
    }
    
    const canonicalUrl = marketplace ? buildCanonicalUrl(asin, marketplace) : null;
    
    return {
      success: true,
      asin,
      marketplace,
      canonicalUrl,
      wasCleaned: originalWasPolluted || trimmed !== canonicalUrl,
      originalWasPolluted,
      error: null,
    };
  }
  
  // Case 3: Search query (not a URL or ASIN)
  return {
    success: true,
    asin: null,
    marketplace: null,
    canonicalUrl: null,
    wasCleaned: false,
    originalWasPolluted: false,
    error: null, // Not an error - it's a search query
  };
}

/**
 * Get all canonical URLs for a given ASIN across all marketplaces.
 */
export function getAllMarketplaceUrls(asin: string): Record<string, string> {
  const marketplaces = ['DE', 'IT', 'FR', 'ES'];
  const urls: Record<string, string> = {};
  
  for (const mp of marketplaces) {
    urls[mp] = buildCanonicalUrl(asin, mp);
  }
  
  return urls;
}
