import { useEffect, useState } from 'react';

/**
 * ETA estimator for the verification meter.
 *
 * Linear extrapolation from observed completion rate:
 *
 *   etaMs = (total - confirmed) * elapsedMs / confirmed
 *
 * Rules:
 *   - Returns `etaMs: null` for the first 800 ms after search start —
 *     the rate is too wobbly to project, and the user expects *some*
 *     wait anyway. The caller renders "usually 5–10s" copy in that
 *     window.
 *   - Returns `etaMs: null` when confirmed === 0 (rate undefined).
 *   - Returns `etaMs: null` when nothing's left to do (caller hides).
 *   - Caps at 60s — we'd rather say "still verifying" than scare a
 *     user with "~47s remaining" on a stuck marketplace.
 *
 * The hook is the only place that owns a recurring tick — kept to
 * 500 ms so the meter ticks down smoothly without churning React.
 */
export interface VerificationEta {
  elapsedMs: number;
  etaMs: number | null;
  etaSeconds: number | null;
  /** True for the first 800ms after start — caller shows static copy. */
  isWarmingUp: boolean;
}

const TICK_MS = 500;
const WARMUP_MS = 800;
const MAX_ETA_MS = 60 * 1000;

export function useVerificationEta(
  confirmed: number,
  total: number,
  searchStartedAt: number,
): VerificationEta {
  const [now, setNow] = useState(() => Date.now());

  // Tick only while there's still work to do. Once confirmed === total
  // the meter hides anyway; no point churning a setInterval.
  const stillRunning = confirmed < total && total > 0;

  useEffect(() => {
    if (!stillRunning) return;
    const handle = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(handle);
  }, [stillRunning]);

  const elapsedMs = Math.max(0, now - searchStartedAt);
  const isWarmingUp = elapsedMs < WARMUP_MS;

  let etaMs: number | null = null;
  if (!isWarmingUp && confirmed > 0 && confirmed < total) {
    const remaining = total - confirmed;
    const projected = (remaining * elapsedMs) / confirmed;
    etaMs = Math.min(projected, MAX_ETA_MS);
  }

  return {
    elapsedMs,
    etaMs,
    etaSeconds: etaMs === null ? null : Math.max(0, Math.round(etaMs / 1000)),
    isWarmingUp,
  };
}
