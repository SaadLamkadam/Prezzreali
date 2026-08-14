export type RefreshPriorityTier = 'high' | 'medium' | 'low';

interface RefreshContext {
  isSSR?: boolean;
  isCrawler?: boolean;
}

const REFRESH_INTERVALS_MS: Record<RefreshPriorityTier, number> = {
  high: 5 * 60 * 1000,
  medium: 15 * 60 * 1000,
  low: 60 * 60 * 1000,
};

/**
 * Hard safety guard: never trigger background refresh during SSR or crawler traffic.
 */
export function shouldRefreshNow(context: RefreshContext): boolean {
  if (context.isSSR) return false;
  if (context.isCrawler) return false;
  return true;
}

/**
 * Priority-tiered refresh cadence. Lower tier must always refresh less frequently.
 */
export function getRefreshIntervalMs(tier: RefreshPriorityTier): number {
  return REFRESH_INTERVALS_MS[tier];
}

