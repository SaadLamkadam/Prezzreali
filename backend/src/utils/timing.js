/**
 * Stochastic timing for outbound scrape requests.
 *
 * Amazon's bot-detection runs ML over per-session inter-request intervals.
 * Real users have variance from reading, scrolling, decision-making; a
 * scraper with `await sleep(1500)` between requests has a tight Gaussian
 * at exactly 1500ms, which is detectable.
 *
 * `humanDelayMs(base)` returns a randomized delay around `base`:
 *   - Symmetric variance: ±variancePct (default 40%) of base
 *   - Reading pause: with probability `readingPauseProb` (default 10%) an
 *     extra 0..readingPauseMaxMs is added (mimics user reading a page)
 *   - Floor: never below `minMs` (default 500) so we don't outrun the
 *     marketplace's rate limiter even on a lucky low draw
 *
 * Use `humanSleep(base)` from any outbound-request hot path that previously
 * had a fixed `sleep()`. Pure-internal loops (queue polling, tick pacing)
 * should keep `sleep()` — variance there serves no purpose.
 *
 * Splitting `humanDelayMs` (pure) from `humanSleep` (async) lets tests
 * verify the distribution without waiting for real timers.
 */

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const DEFAULTS = Object.freeze({
  variancePct: 0.4,
  readingPauseProb: 0.1,
  readingPauseMaxMs: 8000,
  minMs: 500,
});

export function humanDelayMs(baseMs, opts = {}) {
  const {
    variancePct = DEFAULTS.variancePct,
    readingPauseProb = DEFAULTS.readingPauseProb,
    readingPauseMaxMs = DEFAULTS.readingPauseMaxMs,
    minMs = DEFAULTS.minMs,
    rng = Math.random,
  } = opts;
  const jitter = (rng() - 0.5) * 2 * baseMs * variancePct;
  const readingPause = rng() < readingPauseProb ? rng() * readingPauseMaxMs : 0;
  const raw = baseMs + jitter + readingPause;
  return Math.max(minMs, Math.round(raw));
}

export async function humanSleep(baseMs, opts = {}) {
  await sleep(humanDelayMs(baseMs, opts));
}
