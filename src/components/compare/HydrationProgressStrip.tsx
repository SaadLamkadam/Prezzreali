import { HydrationProgress } from '@/components/HydrationProgress';
import type { Marketplace } from '@/types/product';
import type { SearchResultLike } from '@/lib/compare/wrapResults';

interface HydrationProgressStripProps {
  results: SearchResultLike[];
  hydrationTimedOut: boolean;
  className?: string;
}

const ALL_MARKETS: Marketplace[] = ['DE', 'IT', 'FR', 'ES'];

/**
 * Computes per-marketplace confirmation state from the visible result set
 * and renders the progress strip. Returns null when there's nothing to
 * report on (no results yet).
 *
 * A market is "confirmed" once at least one product has a non-pending
 * price slot for it with a known shippingPrice. Force-completes when the
 * hydration timeout has fired so the strip never gets stuck.
 */
export function HydrationProgressStrip({
  results,
  hydrationTimedOut,
  className,
}: HydrationProgressStripProps) {
  if (results.length === 0) return null;

  const confirmed: Partial<Record<Marketplace, boolean>> = {};
  for (const r of results) {
    for (const p of r.product.prices || []) {
      if (!p.needsHydration && p.shippingPrice !== null) {
        confirmed[p.marketplace as Marketplace] = true;
      }
    }
  }

  const anyPending =
    ALL_MARKETS.some((m) => !confirmed[m]) &&
    results.some((r) => r.product.prices?.some((p) => p.needsHydration));

  if (hydrationTimedOut || !anyPending) {
    ALL_MARKETS.forEach((m) => {
      confirmed[m] = true;
    });
  }

  return <HydrationProgress marketStates={confirmed} className={className} />;
}
