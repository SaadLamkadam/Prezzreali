import { AlertTriangle, Clock, Database } from 'lucide-react';
import { useLocale } from '@/lib/i18n/LocaleContext';
import { cn } from '@/lib/utils';

interface CacheFreshnessChipProps {
  /**
   * Source of the result envelope. 'scraped-cached' carries a full
   * cachedAt + age; 'catalog' is the persistent snapshot (older, no
   * meaningful age to show); 'stale' marks a row whose freshnessScore
   * has expired or the server flagged stale=true.
   * Other modes don't render the chip at all.
   */
  mode?: 'scraped-cached' | 'catalog' | 'stale';
  /** ISO timestamp of when the cache entry was written. */
  cachedAt?: string;
  /** Wall-clock age in seconds. Server-computed so client clock skew can't make it look stale. */
  cacheAgeSeconds?: number;
  /** True while the client is refetching for a silent refresh. */
  refreshing?: boolean;
  className?: string;
}

function formatAge(ageSeconds: number, t: (k: string, vars?: Record<string, string>) => string): string {
  if (ageSeconds < 60) return t('cache.justNow');
  const minutes = Math.floor(ageSeconds / 60);
  if (minutes < 60) return t('cache.minutesAgo', { n: String(minutes) });
  const hours = Math.floor(minutes / 60);
  return t('cache.hoursAgo', { n: String(hours) });
}

/**
 * Renders the freshness indicator for cached and catalog results.
 *
 *   scraped-cached: "Updated 11 min ago · refreshing…"
 *   catalog:        "From our catalog"  (no age — the persisted snapshot
 *                                        doesn't carry a meaningful one)
 *
 * The chip is the user-facing contract behind "scrape ahead of demand,
 * serve instantly, refresh silently": it tells the user when the data was
 * last verified and whether a background refresh is in flight. Live
 * scrapes render nothing — never fakes a cached badge for fresh data.
 */
export function CacheFreshnessChip({
  mode = 'scraped-cached',
  cachedAt,
  cacheAgeSeconds,
  refreshing,
  className,
}: CacheFreshnessChipProps) {
  const { t } = useLocale();

  if (mode === 'stale') {
    return (
      <div
        className={cn(
          'inline-flex items-center gap-1.5 text-xs text-warning',
          className,
        )}
        role="status"
      >
        <AlertTriangle className="h-3 w-3" aria-hidden="true" />
        <span>{t('compare.staleRowChip')}</span>
      </div>
    );
  }

  if (mode === 'catalog') {
    return (
      <div
        className={cn(
          'inline-flex items-center gap-1.5 text-xs text-muted-foreground',
          className,
        )}
        role="status"
      >
        <Database className="h-3 w-3" aria-hidden="true" />
        <span>{t('cache.catalogLabel')}</span>
      </div>
    );
  }

  if (cachedAt === undefined && cacheAgeSeconds === undefined) return null;
  const age = typeof cacheAgeSeconds === 'number' ? cacheAgeSeconds : 0;

  return (
    <div
      className={cn(
        'inline-flex items-center gap-1.5 text-xs text-muted-foreground',
        className,
      )}
      role="status"
      aria-live="polite"
    >
      <Clock className="h-3 w-3" aria-hidden="true" />
      <span>{t('cache.updated', { age: formatAge(age, t) })}</span>
      {refreshing && (
        <>
          <span aria-hidden="true">·</span>
          <span className="text-foreground/70">{t('cache.refreshing')}</span>
        </>
      )}
    </div>
  );
}
