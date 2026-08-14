import { AlertTriangle } from 'lucide-react';
import { useLocale } from '@/lib/i18n/LocaleContext';
import { cn } from '@/lib/utils';

interface DegradedBannerProps {
  /** Cache age in seconds at the moment we fell back to stale cache. */
  cacheAgeSeconds?: number;
  className?: string;
}

/**
 * Renders when the search response carried `degraded: true` — meaning the
 * live scrape failed and we served the previous cache envelope as a
 * fallback (S11.3).
 *
 * The contract: never blank the page during a transient Amazon outage,
 * but tell the user the data they're seeing was last verified some time
 * ago, so they can decide whether to wait or click through anyway.
 */
export function DegradedBanner({ cacheAgeSeconds, className }: DegradedBannerProps) {
  const { t } = useLocale();
  const minutes = cacheAgeSeconds ? Math.max(1, Math.round(cacheAgeSeconds / 60)) : 0;
  return (
    <div
      role="alert"
      className={cn(
        'flex items-start gap-2 rounded border border-warning/40 bg-warning/5 px-3 py-2 text-xs text-foreground',
        className,
      )}
    >
      <AlertTriangle className="h-4 w-4 mt-0.5 text-warning shrink-0" aria-hidden="true" />
      <div>
        <p className="font-medium">{t('degraded.title')}</p>
        <p className="text-muted-foreground mt-0.5">
          {t('degraded.body', { minutes: String(minutes) })}
        </p>
      </div>
    </div>
  );
}
