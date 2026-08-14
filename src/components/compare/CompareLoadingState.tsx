import { Loader2 } from 'lucide-react';
import { Skeleton } from '@/components/ui/skeleton';

interface CompareLoadingStateProps {
  query: string;
  hydratedCount?: number;
  totalSlots?: number;
  pendingCount?: number;
}

/** First-paint skeleton shown while the live /api/search call resolves. */
export function CompareLoadingState({
  query,
  hydratedCount = 0,
  totalSlots = 0,
  pendingCount = 0,
}: CompareLoadingStateProps) {
  const hasMeasuredProgress = totalSlots > 0;
  const completedSlots = Math.min(hydratedCount, totalSlots);
  const progress = hasMeasuredProgress ? completedSlots / totalSlots : 0;
  const statusLabel = hasMeasuredProgress
    ? pendingCount > 0
      ? `Loading marketplace prices: ${completedSlots} of ${totalSlots} complete`
      : `Finalizing ${totalSlots} loaded marketplace prices`
    : 'Searching the catalog and Amazon marketplaces';

  return (
    <div
      className="grid grid-cols-1 lg:grid-cols-4 gap-4 lg:gap-8 min-h-[680px]"
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label={statusLabel}
    >
      <div className="hidden lg:block lg:col-span-1">
        <div className="rounded-lg border border-border bg-card p-4 space-y-5">
          <Skeleton className="h-5 w-24" />
          <div className="space-y-3">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-3/4" />
          </div>
        </div>
      </div>

      <div className="col-span-1 lg:col-span-3 space-y-6 lg:space-y-8">
        <div className="space-y-2 lg:flex lg:items-center lg:justify-between lg:space-y-0">
          <div>
            <h2 className="flex items-center gap-2 text-xl lg:text-2xl font-bold text-foreground break-words">
              <Loader2 className="h-5 w-5 shrink-0 animate-spin text-primary" aria-hidden="true" />
              {hasMeasuredProgress ? 'Loading marketplace prices…' : 'Searching marketplaces…'}
            </h2>
            <p className="text-sm text-muted-foreground mt-1">
              for <strong className="text-foreground">{query}</strong>
            </p>
            {hasMeasuredProgress ? (
              <div className="mt-3 max-w-sm">
                <div className="flex justify-between gap-3 text-xs text-muted-foreground">
                  <span>Marketplace prices</span>
                  <span className="tabular-nums">{completedSlots}/{totalSlots} loaded</span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                  <div
                    className="h-full origin-left rounded-full bg-primary transition-transform duration-500 ease-out"
                    style={{ transform: `scaleX(${progress})` }}
                  />
                </div>
              </div>
            ) : (
              <p className="mt-3 text-xs text-muted-foreground">
                Waiting for the first search response
              </p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-x-6 gap-y-12 lg:gap-x-8 lg:gap-y-16">
          {[0, 1, 2, 3, 4, 5].map((card) => (
            <div key={card} className="space-y-4">
              <Skeleton className="aspect-square w-full rounded-none" />
              <div className="space-y-2.5">
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-4 w-full" />
                <Skeleton className="h-4 w-2/3" />
                <div className="flex items-baseline justify-between pt-1 gap-2">
                  <Skeleton className="h-6 w-20" />
                  <Skeleton className="h-3 w-16" />
                </div>
                <Skeleton className="h-3 w-32 mt-2" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Inline skeleton shown during a /expand call after the initial paint. */
export function LoadMoreLoadingState() {
  return (
    <div className="space-y-6 pt-4" aria-live="polite">
      <div className="flex items-center justify-center gap-4">
        <div>
          <p className="text-lg font-semibold text-foreground">Loading more results…</p>
          <p className="text-sm text-muted-foreground">Fetching additional products</p>
        </div>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-x-6 gap-y-12 lg:gap-x-8 lg:gap-y-16 animate-pulse">
        {[0, 1, 2].map((card) => (
          <div key={card} className="space-y-4">
            <Skeleton className="aspect-square w-full rounded-none" />
            <div className="space-y-2.5">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-2/3" />
              <div className="flex items-baseline justify-between pt-1 gap-2">
                <Skeleton className="h-6 w-20" />
                <Skeleton className="h-3 w-16" />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
