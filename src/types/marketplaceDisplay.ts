/**
 * Mirrors the shape returned by GET /api/products/:asin/marketplace-display.
 * Backend contract: backend/src/services/offerSnapshotReadModel.js
 *   - deriveDisplayRow
 *   - INV-SNAPSHOT-001
 *
 * The displayState enum is the switch the UI uses. Never infer trust from
 * raw price + timestamp values; always read displayState first.
 */

export type MarketplaceDisplayState =
  | 'CONFIRMED_TODAY'
  | 'LAST_CONFIRMED_WITH_RECENT_FAILURE'
  | 'LAST_CONFIRMED_STALE'
  | 'NEVER_CHECKED'
  | 'UNAVAILABLE'
  | 'FAILED_NO_PRIOR_CONFIRMED';

export interface MarketplaceDisplayRow {
  marketplace: string;
  latestAttempt: unknown | null;
  lastConfirmed: unknown | null;
  displayState: MarketplaceDisplayState;
  displayTotal: number | null;
  displayShipping: number | null;
  displayCurrency: string | null;
  displayCheckedAt: string | null;
  displayFailureReason: string | null;
  userMessage: string;
}

export interface MarketplaceDisplayResponse {
  asin: string;
  marketplaces: MarketplaceDisplayRow[];
}
