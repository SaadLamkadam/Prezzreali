import type { DiscoveryCandidate } from '@/lib/discoveryEngine';

interface ResolverResponseItem {
  asin?: string;
  marketplace?: string;
  resolved?: {
    verificationStatus?: string;
  };
}

interface ResolverResponse {
  resolved?: ResolverResponseItem[];
}

function normalizeResolverMarketplace(marketplace: string): string {
  const normalized = marketplace.trim().toLowerCase();
  if (normalized === 'uk') return 'co.uk';
  return normalized;
}

function keyFor(asin: string, marketplace: string): string {
  return `${asin.toUpperCase()}:${normalizeResolverMarketplace(marketplace)}`;
}

/**
 * Enforces resolver handoff before any discovery candidate can be displayed.
 * Candidates that fail resolver verification are excluded from display.
 */
export async function resolveCandidatesForDisplay(
  candidates: DiscoveryCandidate[]
): Promise<DiscoveryCandidate[]> {
  if (candidates.length === 0) {
    return [];
  }

  const endpoint = import.meta.env.VITE_SCRAPER_ENDPOINT || '/api/discover';
  const response = await fetch(`${endpoint}/resolve`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      candidates: candidates.map((candidate) => ({
        asin: candidate.asin,
        marketplace: candidate.marketplace,
      })),
    }),
  });

  if (!response.ok) {
    throw new Error(`Resolver verification failed: HTTP ${response.status}`);
  }

  const payload = (await response.json()) as ResolverResponse;
  const resolved = Array.isArray(payload.resolved) ? payload.resolved : [];

  const allowedKeys = new Set(
    resolved
      .filter((item) => item.asin && item.marketplace)
      .filter((item) => item.resolved?.verificationStatus !== 'failed')
      .map((item) => keyFor(item.asin!, item.marketplace!))
  );

  return candidates.filter((candidate) =>
    allowedKeys.has(keyFor(candidate.asin, candidate.marketplace))
  );
}

