import { Check, Loader2 } from 'lucide-react';
import { useLocale } from '@/lib/i18n/LocaleContext';
import { MARKETPLACE_FLAGS, type Marketplace } from '@/types/product';
import { cn } from '@/lib/utils';

interface HydrationProgressProps {
  /** Per-marketplace check state — true if confirmed (price + shipping known). */
  marketStates: Partial<Record<Marketplace, boolean>>;
  className?: string;
}

const ORDER: Marketplace[] = ['DE', 'IT', 'FR', 'ES'];

/**
 * Tight, confidence-building progress strip:
 *   [⟳] Confirming Malta delivery   2 / 5   🇩🇪✓ 🇮🇹✓ 🇫🇷⟳ 🇪🇸⟳ 🇬🇧⟳
 *   ───────────────────░░░░░░░░░░░░░  (40% animated bar)
 *
 * Replaces the previous paragraph-length alert. Specific, fast, satisfying
 * to watch fill up — exactly the "wow" feedback the user asked for.
 */
export function HydrationProgress({ marketStates, className }: HydrationProgressProps) {
  const { t } = useLocale();

  const total = ORDER.length;
  const done = ORDER.filter((m) => marketStates[m]).length;
  const allDone = done === total;
  const pct = Math.round((done / total) * 100);

  return (
    <div
      className={cn(
        'rounded-md border bg-card/60 backdrop-blur',
        allDone ? 'border-success/40' : 'border-warning/40',
        className
      )}
      role="status"
      aria-live="polite"
    >
      <div className="flex items-center gap-3 px-3 py-2 text-sm">
        {allDone ? (
          <Check className="h-4 w-4 text-success shrink-0" aria-hidden="true" />
        ) : (
          <Loader2 className="h-4 w-4 text-warning animate-spin shrink-0" aria-hidden="true" />
        )}

        <span className={cn('font-medium', allDone ? 'text-success' : 'text-foreground')}>
          {allDone ? t('compare.hydrationDone') : t('compare.hydrationProgress')}
        </span>

        <span className="tabular-figures text-muted-foreground">
          {done}/{total}
        </span>

        {/* Per-market status pips — visible feedback the eye loves */}
        <ul className="ml-auto flex items-center gap-1.5">
          {ORDER.map((m) => {
            const ok = !!marketStates[m];
            return (
              <li
                key={m}
                className={cn(
                  'inline-flex items-center gap-0.5 text-[11px] transition-opacity',
                  ok ? 'opacity-100' : 'opacity-50'
                )}
                title={m}
              >
                <span aria-hidden="true">{MARKETPLACE_FLAGS[m]}</span>
                {ok ? (
                  <Check className="h-2.5 w-2.5 text-success" aria-hidden="true" />
                ) : (
                  <Loader2 className="h-2.5 w-2.5 text-warning animate-spin" aria-hidden="true" />
                )}
              </li>
            );
          })}
        </ul>
      </div>

      {/* Thin progress bar — scaleX is compositor-friendly (no layout recalc) */}
      <div className="h-0.5 w-full bg-border/30 overflow-hidden">
        <div
          className={cn(
            'h-full origin-left transition-transform duration-500 ease-out',
            allDone ? 'bg-success' : 'bg-warning'
          )}
          style={{ transform: `scaleX(${pct / 100})` }}
        />
      </div>
    </div>
  );
}
