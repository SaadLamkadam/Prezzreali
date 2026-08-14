import { affiliateApi } from '@/lib/api';
import { Marketplace, AvailabilityStatus } from '@/types/product';

function generateClickId(): string {
  // Matches backend regex /^[a-z0-9-]{8,64}$/ — a tampered id never
  // reaches the survey endpoint.
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  let out = '';
  for (let i = 0; i < 32; i += 1) {
    out += Math.floor(Math.random() * 16).toString(16);
  }
  return out;
}

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000';

export interface ResolverResult {
  asin: string;
  marketplace: Marketplace;
  availability: AvailabilityStatus;
  basePrice: number | null;
  shippingPrice: number | null;
  totalPrice: number | null;
  currency: string;
  deliveryDays: string | null;
  confidence: number;
  lastChecked: string;
  source: 'cache' | 'lightweight' | 'fallback';
}

interface AffiliateUrlResponse {
  redirectUrl: string;
  hasAffiliate: boolean;
  /**
   * Per-marketplace client-generated click id baked into the redirect
   * URL. Used by the trust-loop survey to find the corresponding
   * clickthrough_observations row when the user answers the post-click
   * question.
   */
  clickId: string;
}

export function getAffiliateRedirectUrl(asin: string, marketplace: Marketplace): string {
  return affiliateApi.getRedirectUrl(asin, marketplace);
}

export async function generateAffiliateUrl(
  asin: string,
  marketplace: Marketplace
): Promise<AffiliateUrlResponse> {
  return {
    redirectUrl: affiliateApi.getRedirectUrl(asin, marketplace),
    hasAffiliate: true,
    // Synthetic clickId for the synchronous fallback. Real click attribution
    // requires a server round-trip via generateBatchAffiliateUrls.
    clickId: `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  };
}

export interface BatchAffiliateOptions {
  cacheAgeSeconds?: number;
  /**
   * Per-marketplace snapshot of what the user actually saw at click time.
   * Forwarded into the redirect URL so the backend can write a
   * clickthrough_observations row for the trust-loop daily aggregator.
   */
  seenByMarketplace?: Partial<Record<Marketplace, {
    basePrice: number | null;
    shippingPrice: number | null;
    totalPrice: number | null;
    currency: string | null;
  }>>;
}

export async function generateBatchAffiliateUrls(
  asin: string,
  marketplaces: Marketplace[],
  options?: BatchAffiliateOptions
): Promise<Record<Marketplace, AffiliateUrlResponse>> {
  const urls = {} as Record<Marketplace, AffiliateUrlResponse>;
  for (const mp of marketplaces) {
    const seen = options?.seenByMarketplace?.[mp];
    // One clickId per (asin, marketplace) per render — baked into both
    // the redirect URL (so right-click "open in new tab" still records
    // it) and exposed on the response for the click handler.
    const clickId = generateClickId();
    urls[mp] = {
      redirectUrl: affiliateApi.getRedirectUrl(asin, mp, {
        cacheAgeSeconds: options?.cacheAgeSeconds,
        seenBasePrice: seen?.basePrice ?? undefined,
        seenShippingPrice: seen?.shippingPrice ?? undefined,
        seenTotalPrice: seen?.totalPrice ?? undefined,
        seenCurrency: seen?.currency ?? undefined,
        clickId,
      }),
      hasAffiliate: true,
      clickId,
    };
  }
  return urls;
}

export async function resolvePrice(
  asin: string,
  marketplace: Marketplace
): Promise<ResolverResult | null> {
  try {
    const res = await fetch(
      `${API_URL}/api/discover/resolve?asin=${asin}&marketplace=${marketplace}`
    );
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}

export async function resolvePricesAll(
  asin: string
): Promise<Record<Marketplace, ResolverResult> | null> {
  try {
    const res = await fetch(`${API_URL}/api/discover/resolve-all?asin=${asin}`);
    if (!res.ok) return null;
    const data = await res.json();
    return data.marketplaces;
  } catch {
    return null;
  }
}

export async function invalidateCache(
  asin: string,
  marketplace?: Marketplace
): Promise<boolean> {
  try {
    await affiliateApi.invalidateCache(asin, marketplace);
    return true;
  } catch {
    return false;
  }
}

export function isPurchasable(status: AvailabilityStatus): boolean {
  return status === 'available' || status === 'restricted';
}
