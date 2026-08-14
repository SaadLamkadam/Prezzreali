/**
 * MarketplaceSnapshotBadge — renders a single marketplace row from the
 * snapshot-display API (`GET /api/products/:asin/marketplace-display`).
 *
 * The Snapshot Preservation Rule (INV-SNAPSHOT-001) requires the UI to
 * distinguish today's attempt from yesterday's confirmed truth. This
 * component is the visual contract: it switches on `displayState` and
 * never infers trust from raw price/timestamp values.
 *
 * Forbidden by design:
 *   - showing a stale confirmed price as if it were today's
 *   - showing "Free shipping" for any state other than CONFIRMED_TODAY with shipping 0
 *   - showing a green/success tone for LAST_CONFIRMED_* or FAILED_*
 */

import type {
  MarketplaceDisplayRow,
  MarketplaceDisplayState,
} from '@/types/marketplaceDisplay';

interface Props {
  row: MarketplaceDisplayRow;
}

const STATE_TONE: Record<MarketplaceDisplayState, string> = {
  CONFIRMED_TODAY: 'text-success',
  LAST_CONFIRMED_WITH_RECENT_FAILURE: 'text-muted-foreground',
  LAST_CONFIRMED_STALE: 'text-muted-foreground',
  NEVER_CHECKED: 'text-muted-foreground',
  UNAVAILABLE: 'text-muted-foreground',
  FAILED_NO_PRIOR_CONFIRMED: 'text-muted-foreground',
};

function formatPrice(amount: number | null, currency: string | null): string {
  if (amount === null) return 'Price unavailable';
  const code = currency === 'EUR' ? '€' : (currency ?? '€');
  return `${code}${amount.toFixed(2)}`;
}

function formatCheckedAt(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function MarketplaceSnapshotBadge({ row }: Props) {
  const tone = STATE_TONE[row.displayState];

  // CONFIRMED_TODAY — show the price prominently, success tone.
  if (row.displayState === 'CONFIRMED_TODAY') {
    return (
      <div className="space-y-0.5">
        <p className={`text-base font-semibold ${tone}`}>
          {formatPrice(row.displayTotal, row.displayCurrency)}
        </p>
        <p className="text-xs text-muted-foreground">Confirmed today</p>
      </div>
    );
  }

  // LAST_CONFIRMED_WITH_RECENT_FAILURE — show yesterday's price + today's failure.
  // The preservation contract: never hide that yesterday's price still exists.
  if (row.displayState === 'LAST_CONFIRMED_WITH_RECENT_FAILURE') {
    const checkedAt = formatCheckedAt(row.displayCheckedAt);
    return (
      <div className="space-y-0.5">
        <p className={`text-base font-medium ${tone}`}>
          {formatPrice(row.displayTotal, row.displayCurrency)}
        </p>
        <p className="text-xs text-muted-foreground">
          Last confirmed{checkedAt ? ` ${checkedAt}` : ''}
        </p>
        {row.displayFailureReason ? (
          <p className="text-[11px] text-warning">
            Today's refresh: {row.displayFailureReason}
          </p>
        ) : null}
      </div>
    );
  }

  // LAST_CONFIRMED_STALE — show price but explicitly muted as outdated.
  if (row.displayState === 'LAST_CONFIRMED_STALE') {
    const checkedAt = formatCheckedAt(row.displayCheckedAt);
    return (
      <div className="space-y-0.5">
        <p className={`text-base font-medium ${tone}`}>
          {formatPrice(row.displayTotal, row.displayCurrency)}
        </p>
        <p className="text-[11px] text-warning">
          Outdated{checkedAt ? ` (${checkedAt})` : ''}
        </p>
      </div>
    );
  }

  // UNAVAILABLE — no fall-through to lastConfirmed. The marketplace stopped
  // shipping; yesterday's price would mislead.
  if (row.displayState === 'UNAVAILABLE') {
    return (
      <div className="space-y-0.5">
        <p className="text-sm text-muted-foreground">Not deliverable to Malta</p>
      </div>
    );
  }

  // FAILED_NO_PRIOR_CONFIRMED — surface the failure reason explicitly.
  if (row.displayState === 'FAILED_NO_PRIOR_CONFIRMED') {
    return (
      <div className="space-y-0.5">
        <p className="text-sm text-muted-foreground">Price unavailable</p>
        {row.displayFailureReason ? (
          <p className="text-[11px] text-muted-foreground">
            Last check: {row.displayFailureReason}
          </p>
        ) : null}
      </div>
    );
  }

  // NEVER_CHECKED — explicit "queued" state, not a fake-loading.
  return (
    <div className="space-y-0.5">
      <p className="text-sm text-muted-foreground">Not checked yet</p>
      <p className="text-[11px] text-muted-foreground">Queued for next refresh</p>
    </div>
  );
}
