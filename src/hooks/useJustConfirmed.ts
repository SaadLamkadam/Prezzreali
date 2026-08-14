import { useEffect, useRef, useState } from 'react';

/**
 * Returns `true` for one tick (~1.2s, matching the row-confirmed animation
 * duration) when `confirmed` flips from false to true. Used to trigger the
 * "row just settled" flash without making the parent component own the
 * timing.
 *
 * Intentionally idempotent: re-rendering with the same `confirmed` value
 * after the flash window does not re-trigger.
 */
export function useJustConfirmed(confirmed: boolean, durationMs = 1200): boolean {
  const wasConfirmed = useRef<boolean>(confirmed);
  const [flashing, setFlashing] = useState(false);

  useEffect(() => {
    if (!wasConfirmed.current && confirmed) {
      setFlashing(true);
      const handle = window.setTimeout(() => setFlashing(false), durationMs);
      return () => window.clearTimeout(handle);
    }
    wasConfirmed.current = confirmed;
  }, [confirmed, durationMs]);

  return flashing;
}
