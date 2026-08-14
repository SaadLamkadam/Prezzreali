import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { statsApi } from '@/lib/api';
import type { StatsTruth } from '@/lib/api/stats';
import { MARKETPLACE_FLAGS, MARKETPLACE_NAMES, type Marketplace } from '@/types/product';
import { cn } from '@/lib/utils';

const COVERAGE_MARKETS: Marketplace[] = ['DE', 'IT', 'FR', 'ES'];

const STALE_AGE_SECONDS = 600;

function formatAge(seconds: number): string {
  if (seconds < 60) return 'just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ago`;
}

function formatDataAge(generatedAt: string | undefined): string | null {
  if (!generatedAt) return null;
  const ageMs = Date.now() - new Date(generatedAt).getTime();
  const ageSeconds = Math.floor(ageMs / 1000);
  if (ageSeconds < 10) return null;
  if (ageSeconds < 90) return `${ageSeconds}s ago`;
  const minutes = Math.floor(ageSeconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ago`;
}

interface AsinLabel {
  eyebrow: string;
}

function deriveAsinLabel(truth: StatsTruth | undefined): AsinLabel {
  if (!truth) return { eyebrow: 'Partial catalog' };
  switch (truth.asinCountSource) {
    case 'live':
      return { eyebrow: 'Tracked catalog' };
    case 'cached':
      return { eyebrow: 'Cached catalog' };
    case 'partial':
      return { eyebrow: 'Partial catalog' };
    case 'seed':
    case 'unknown':
    default:
      return { eyebrow: 'Partial catalog' };
  }
}

interface OfferLabel {
  eyebrow: string;
}

function deriveOfferLabel(truth: StatsTruth | undefined): OfferLabel {
  // V1: base prices only. No delivery confirmation. Always show 'Prices checked'.
  return { eyebrow: 'Prices checked' };
  void truth; // truth used by caller for asin/refresh labels
}

interface RefreshLabel {
  eyebrow: string;
  value: string;
  isStale: boolean;
}

function deriveRefreshLabel(
  truth: StatsTruth | undefined,
  fallbackAgeSeconds: number,
): RefreshLabel {
  if (!truth) {
    return {
      eyebrow: 'Refresh status unknown',
      value: '—',
      isStale: false,
    };
  }
  if (truth.lastRefreshStatus === 'unknown' || truth.lastRefreshAgeSeconds === null) {
    return {
      eyebrow: 'Refresh status unknown',
      value: '—',
      isStale: false,
    };
  }
  const ageSeconds = truth.lastRefreshAgeSeconds ?? fallbackAgeSeconds;
  const isStale =
    truth.lastRefreshStatus === 'stale' || ageSeconds > STALE_AGE_SECONDS;
  return {
    eyebrow: isStale ? 'Stats may be stale' : 'Last successful refresh',
    value: formatAge(ageSeconds),
    isStale,
  };
}

export function HeroStats() {
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['public-stats'],
    queryFn: () => statsApi.get(),
    // Dev: treat every response as immediately stale so refetch fires on every
    // mount/focus, reflecting live DB state. Prod: 60s to avoid hammering the API.
    staleTime: import.meta.env.DEV ? 0 : 60_000,
    refetchInterval: import.meta.env.DEV ? 15_000 : 60_000,
    refetchOnWindowFocus: true,
    refetchIntervalInBackground: false,
    retry: 1,
  });

  // Task 1: force refetch when tab returns to foreground (covers background-throttle bug)
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        refetch();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [refetch]);

  // Task 2: preserve last successful fetch for degraded display on error
  const lastGoodDataRef = useRef<typeof data>(undefined);
  useEffect(() => {
    if (data) lastGoodDataRef.current = data;
  }, [data]);

  // Task 2: dev-only actionable warning when backend is unreachable
  useEffect(() => {
    if (isError && import.meta.env.DEV) {
      console.error(
        '[HeroStats] /api/stats fetch failed.\n' +
          'If running locally, start the backend:\n' +
          '  cd backend && SKIP_DB=false node src/server.js\n' +
          'Then verify it is on port 5001:\n' +
          '  lsof -i :5001',
      );
    }
  }, [isError]);

  // Task 4: client-side growth detection — flashes "Growing catalog" for 4s on count increase
  const prevAsinCountRef = useRef<number>(0);
  const [isGrowing, setIsGrowing] = useState(false);

  useEffect(() => {
    if (!data) return;
    const current = data.asinCount ?? 0;
    if (prevAsinCountRef.current > 0 && current > prevAsinCountRef.current) {
      setIsGrowing(true);
      const timer = setTimeout(() => setIsGrowing(false), 4000);
      prevAsinCountRef.current = current;
      return () => clearTimeout(timer);
    }
    prevAsinCountRef.current = current;
  }, [data]);

  if (isLoading) {
    return (
      <div className="mt-6 border-y border-border/40 py-4 animate-pulse">
        <div className="h-4 w-56 rounded bg-muted mb-2" />
        <div className="h-3 w-80 rounded bg-muted/60" />
      </div>
    );
  }

  // Task 2: show last known data on error rather than disappearing
  const displayData = data ?? lastGoodDataRef.current;
  if (!displayData) return null;

  const isShowingStale = isError && !!lastGoodDataRef.current;

  const asinCount = displayData.asinCount ?? 0;
  const offerCount = displayData.maltaDeliverableOfferCount ?? 0;
  const ageSeconds = displayData.lastRefreshAgeSeconds ?? 0;

  const asinLabel = deriveAsinLabel(displayData.statsTruth);
  const offerLabel = deriveOfferLabel(displayData.statsTruth);
  const refreshLabel = deriveRefreshLabel(displayData.statsTruth, ageSeconds);

  // Task 3: compute how old the stats snapshot is
  const dataAge = formatDataAge(displayData.generatedAt);

  // Task 5: server-side growth flag merges with client-side detection
  const serverGrowing = displayData.isGrowing ?? false;
  const showGrowing = isGrowing || serverGrowing;

  return (
    <div className="mt-6 border-y border-border/40 py-4">
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-3 mb-3">
        <div>
          <dt className="label-eyebrow text-muted-foreground/80">
            {showGrowing ? 'Growing catalog' : asinLabel.eyebrow}
          </dt>
          <dd
            className={cn(
              'text-sm font-medium text-foreground transition-colors duration-1000',
              showGrowing && 'text-success',
            )}
            style={{ fontFamily: 'var(--font-display)' }}
          >
            {asinCount.toLocaleString('en-GB')} ASINs tracked
          </dd>
        </div>
        <div>
          <dt className="label-eyebrow text-muted-foreground/80">{offerLabel.eyebrow}</dt>
          <dd className="text-sm font-medium text-foreground" style={{ fontFamily: 'var(--font-display)' }}>
            {offerCount.toLocaleString('en-GB')} prices checked
          </dd>
        </div>
        <div className="col-span-2 sm:col-span-2">
          <dt
            className={
              refreshLabel.isStale
                ? 'label-eyebrow text-muted-foreground'
                : 'label-eyebrow text-muted-foreground/80'
            }
          >
            {refreshLabel.eyebrow}
          </dt>
          <dd className="text-sm font-medium text-foreground" style={{ fontFamily: 'var(--font-display)' }}>
            {refreshLabel.value}
          </dd>
        </div>
      </dl>
      {isShowingStale && (
        <p className="text-xs text-warning mb-2" role="alert">
          Stats temporarily unavailable — showing last known values
        </p>
      )}
      {import.meta.env.DEV && displayData.pricesByMarketplace && (
        <div className="mb-3 flex flex-wrap gap-x-5 gap-y-1">
          {(['DE', 'IT', 'FR', 'ES'] as const).map((mp) => (
            <span key={mp} className="text-xs text-muted-foreground/70 font-mono">
              {MARKETPLACE_FLAGS[mp]} {mp}{' '}
              <span className="text-foreground/80 font-medium">
                {(displayData.pricesByMarketplace![mp] ?? 0).toLocaleString('en-GB')}
              </span>
            </span>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
        {COVERAGE_MARKETS.map((m) => (
          <span key={m} className="inline-flex items-center gap-1.5 text-foreground/70 text-sm">
            <span aria-hidden="true">{MARKETPLACE_FLAGS[m]}</span>
            <span>{MARKETPLACE_NAMES[m]}</span>
          </span>
        ))}
      </div>
      <p className="mt-2 text-xs text-muted-foreground/85">
        Base prices from Amazon DE, IT, FR and ES. Shipping calculated at checkout.{' '}
        <a
          href="/about/data-quality"
          aria-label="See our public data-quality report"
          className="underline-offset-2 hover:underline"
        >
          See our data-quality report →
        </a>
        {dataAge && (
          <>
            {' '}
            <span className="text-muted-foreground/50">· stats {dataAge}</span>
          </>
        )}
      </p>
    </div>
  );
}
