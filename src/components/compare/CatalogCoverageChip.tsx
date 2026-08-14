import { cn } from '@/lib/utils';
import { useLocale } from '@/lib/i18n/LocaleContext';

export type CoverageStatus = 'covered' | 'partial' | 'not-indexed' | 'unknown';

interface CatalogCoverageChipProps {
  status: CoverageStatus;
  className?: string;
}

const STATUS_CONFIG: Record<CoverageStatus, { labelKey: string; classes: string }> = {
  covered: {
    labelKey: 'coverage.indexed',
    classes: 'border-green-500/40 bg-green-500/10 text-green-700 dark:text-green-400',
  },
  partial: {
    labelKey: 'coverage.partial',
    classes: 'border-yellow-500/40 bg-yellow-500/10 text-yellow-700 dark:text-yellow-400',
  },
  'not-indexed': {
    labelKey: 'coverage.notIndexed',
    classes: 'border-border/50 bg-muted/40 text-muted-foreground',
  },
  unknown: {
    labelKey: 'coverage.unknown',
    classes: 'border-border/30 bg-muted/40 text-muted-foreground',
  },
};

/**
 * Small chip that communicates catalog coverage status for a search query.
 * Renders null when status is 'covered' (nothing to communicate).
 */
export function CatalogCoverageChip({ status, className }: CatalogCoverageChipProps) {
  const { t } = useLocale();

  if (status === 'covered') return null;

  const config = STATUS_CONFIG[status];
  return (
    <span
      className={cn(
        'inline-flex items-center rounded border px-2 py-0.5 text-xs font-medium',
        config.classes,
        className,
      )}
    >
      {t(config.labelKey)}
    </span>
  );
}
