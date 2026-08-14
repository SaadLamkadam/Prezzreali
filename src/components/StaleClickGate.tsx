import { useEffect, useState, type MouseEvent } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useLocale } from '@/lib/i18n/LocaleContext';

interface StaleClickGateProps {
  /** Cache age in seconds at the moment the user is clicking. */
  cacheAgeSeconds?: number;
  /** Threshold above which we interrupt — defaults to 30 min. */
  thresholdSeconds?: number;
  /** The href the click would have followed. */
  href: string;
  /** Optional callback to refresh the data behind the click. */
  onRefresh?: () => void;
  children: (handlers: {
    onClick: (e: MouseEvent<HTMLAnchorElement | HTMLButtonElement>) => void;
  }) => React.ReactNode;
}

const DEFAULT_THRESHOLD_SECONDS = 30 * 60;

/**
 * Stale-click gate. When the user clicks "Open on Amazon" on data older
 * than the threshold, we briefly interrupt:
 *
 *   "Last verified 47 min ago — refresh first?"
 *     [Refresh and continue]   [Open anyway]
 *
 * The default keystroke (Enter) refreshes. We never block — the second
 * button always lets the click through. Turns "stale data the user trusted"
 * from a trust-loss into a trust-gain by being explicit about it.
 *
 * When cacheAgeSeconds is undefined or below threshold, the click passes
 * through with no friction.
 */
export function StaleClickGate({
  cacheAgeSeconds,
  thresholdSeconds = DEFAULT_THRESHOLD_SECONDS,
  href,
  onRefresh,
  children,
}: StaleClickGateProps) {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);

  // Reset gate state on unmount so the modal can never linger on a tree
  // that's been torn down.
  useEffect(() => () => setOpen(false), []);

  const isStale =
    typeof cacheAgeSeconds === 'number' && cacheAgeSeconds >= thresholdSeconds;

  const handleClick = (e: MouseEvent<HTMLAnchorElement | HTMLButtonElement>) => {
    if (!isStale) return; // pass-through
    e.preventDefault();
    setOpen(true);
  };

  const ageMinutes = cacheAgeSeconds ? Math.round(cacheAgeSeconds / 60) : 0;

  return (
    <>
      {children({ onClick: handleClick })}
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('staleGate.title')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('staleGate.body', { minutes: String(ageMinutes) })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            {onRefresh && (
              <AlertDialogCancel
                onClick={() => {
                  onRefresh();
                  setOpen(false);
                }}
              >
                {t('staleGate.refresh')}
              </AlertDialogCancel>
            )}
            <AlertDialogAction asChild>
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer sponsored"
                onClick={() => setOpen(false)}
              >
                {t('staleGate.openAnyway')}
              </a>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
