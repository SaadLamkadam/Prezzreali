/**
 * One verification budget for the whole Compare flow.
 *
 * Pre-S9 the codebase had three timeouts and two poll intervals defined in
 * three different files (Compare.tsx, useHydrationTimeout.ts,
 * useCompareSearchPolling.ts). A user who waited 31 seconds saw the page
 * change category twice. There was no single "verification budget" — only a
 * coincidental overlap of constants that drifted apart over time.
 *
 * This module is the single source of truth. Touch one number here and the
 * whole flow agrees about it.
 */

/**
 * Total time we'll allow the on-demand hydration loop to hold the "checking"
 * state before flipping rows to "verification incomplete" (cached prices stay
 * visible, late results still arrive via the slow-lane poll below).
 *
 * 12s: with a large background refresh backlog, a search-triggered job rarely
 * returns inside the old 22s window anyway — that budget just made the progress
 * bar linger and the search feel stuck. Priced results now render immediately
 * (ranking surfaces them first), so we resolve the "checking" state faster and
 * let the slow lane backfill anything that hydrates later.
 */
export const VERIFICATION_BUDGET_MS = 12_000;

/**
 * Active polling cadence while the budget hasn't been spent. The status
 * endpoint is cheap and the UX wants snappy "row just settled" transitions,
 * so we poll fast — but only against /api/search/status, not the heavy
 * /api/search route.
 */
export const ACTIVE_STATUS_POLL_MS = 600;

/**
 * Slow-lane polling cadence after the budget expires. Late hydrations
 * still arrive (Amazon was slow, worker caught up later), so we keep
 * polling — just at a respectful rate that matches "this isn't blocking
 * the user any more".
 */
export const TIMED_OUT_STATUS_POLL_MS = 8_000;
