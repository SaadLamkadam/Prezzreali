import { Check, CheckCircle2, Loader2 } from 'lucide-react';
import { useLocale } from '@/lib/i18n/LocaleContext';
import { cn } from '@/lib/utils';
import { useVerificationEta } from '@/hooks/useVerificationEta';
import type { SearchResultLike } from '@/lib/compare/wrapResults';
import type { MarketplacePrice } from '@/types/product';

interface VerificationMeterProps {
  results: SearchResultLike[];
  hydrationTimedOut: boolean;
  /**
   * When the current search started (Date.now() ms). Used to project a
   * rate-based ETA so the user sees "~3s remaining" instead of an
   * indefinite "pending" state.
   */
  searchStartedAt?: number;
  className?: string;
}

function isConfirmedDeliveryPrice(price: MarketplacePrice) {
  if (price.needsHydration || price.needsReverification) return false;
  if (price.shippingPrice === null || price.totalPrice === null) return false;
  return price.shippingPriceSource === 'confirmed' || price.shippingPriceSource === 'cart-simulated';
}

/**
 * One verification signal for the whole results page.
 *
 *   "Verifying Malta delivery · 8/12 confirmed · ~3s remaining"
 *   [============================------]
 *
 * The ETA flips between three states:
 *   - Warmup (<800 ms after start): static "usually 5–10s" copy.
 *   - Active: rate-based projection, capped at 60s.
 *   - Timed out (budget exceeded): "Some markets still verifying" copy.
 *
 * Returns null when there's nothing to verify or no results yet — the
 * meter exists to *describe in-flight work*, not to fill space.
 */
export function VerificationMeter({
  results,
  hydrationTimedOut,
  searchStartedAt,
  className,
}: VerificationMeterProps) {
  const { t } = useLocale();

  let confirmed = 0;
  let total = 0;
  for (const r of results) {
    for (const p of r.product.prices || []) {
      total += 1;
      if (isConfirmedDeliveryPrice(p)) confirmed += 1;
    }
  }

  // Hooks must run before early returns. useVerificationEta tolerates
  // any input; it just returns nulls when nothing's projectable.
  const eta = useVerificationEta(confirmed, total, searchStartedAt ?? Date.now());

  if (results.length === 0) return null;
  if (total === 0) return null;

  if (confirmed === total) {
    return (
      <div
        className={cn('inline-flex items-center gap-2 text-xs text-muted-foreground', className)}
        role="status"
        aria-live="polite"
      >
        <CheckCircle2 className="h-3.5 w-3.5 text-success" aria-hidden="true" />
        <span>{t('verify.complete')} · {confirmed}/{total}</span>
      </div>
    );
  }

  const pct = total > 0 ? Math.round((confirmed / total) * 100) : 0;

  // Status copy — three states. The eta variant kicks in once we have a
  // rate; before that we render a static "usually X" so the user never
  // stares at an indefinite spinner.
  let statusCopy: string;
  if (hydrationTimedOut && confirmed === 0) {
    statusCopy = t('verify.partialNone');
  } else if (hydrationTimedOut) {
    statusCopy = t('verify.partial');
  } else if (eta.etaSeconds !== null) {
    statusCopy = t('verify.inProgressEta', {
      confirmed: String(confirmed),
      total: String(total),
      seconds: String(eta.etaSeconds),
    });
  } else {
    statusCopy = t('verify.inProgressWarmup', {
      confirmed: String(confirmed),
      total: String(total),
    });
  }

  return (
    <div
      className={cn(
        'rounded border border-border/40 bg-card/50 px-4 py-3',
        className,
      )}
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      <div className="flex items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2 text-muted-foreground">
          {hydrationTimedOut ? (
            <Check className="h-3.5 w-3.5 text-foreground/60" aria-hidden="true" />
          ) : (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" aria-hidden="true" />
          )}
          <span className="text-foreground">{statusCopy}</span>
          {hydrationTimedOut && (
            <span className="ml-1 text-muted-foreground/85">
              · Open Amazon to verify current delivery prices.
            </span>
          )}
        </div>
        <span className="font-medium tabular-nums text-muted-foreground">
          {confirmed}/{total}
        </span>
      </div>
      {/* Compositor-friendly fill — only opacity + transform, never width. */}
      <div className="mt-2 h-1 overflow-hidden rounded bg-muted">
        <div
          className={cn(
            'h-full origin-left transition-transform duration-500 ease-out',
            hydrationTimedOut ? 'bg-foreground/40' : 'bg-primary',
          )}
          style={{ transform: `scaleX(${pct / 100})` }}
        />
      </div>
    </div>
  );
}
