import { cloneElement, type ReactElement } from 'react';
import { useJustConfirmed } from '@/hooks/useJustConfirmed';
import { cn } from '@/lib/utils';

interface RowFlashProps {
  /** True the moment a marketplace row settles into "confirmed". */
  confirmed: boolean;
  /** Single child element — the row markup whose className we extend. */
  children: ReactElement<{ className?: string }>;
}

/**
 * Wraps a row markup element and adds the `animate-row-confirmed` class for
 * one cycle (~1.2s) when `confirmed` first flips from false to true. After
 * the flash, the row returns to its normal styling without re-render churn.
 *
 * Used both in mobile stacked-card view and desktop table rows so the
 * "settled" feedback is identical across breakpoints.
 */
export function RowFlash({ confirmed, children }: RowFlashProps) {
  const flashing = useJustConfirmed(confirmed);
  const existing = children.props.className;
  return cloneElement(children, {
    className: cn(existing, flashing && 'animate-row-confirmed'),
  });
}
