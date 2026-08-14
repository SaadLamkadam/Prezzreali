import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MarketplaceSnapshotBadge } from './MarketplaceSnapshotBadge';
import type { MarketplaceDisplayRow } from '@/types/marketplaceDisplay';

function row(overrides: Partial<MarketplaceDisplayRow> = {}): MarketplaceDisplayRow {
  return {
    marketplace: 'amazon.de',
    latestAttempt: null,
    lastConfirmed: null,
    displayState: 'NEVER_CHECKED',
    displayTotal: null,
    displayShipping: null,
    displayCurrency: null,
    displayCheckedAt: null,
    displayFailureReason: null,
    userMessage: '',
    ...overrides,
  };
}

describe('MarketplaceSnapshotBadge', () => {
  it('CONFIRMED_TODAY renders price prominently with success tone', () => {
    render(
      <MarketplaceSnapshotBadge
        row={row({
          displayState: 'CONFIRMED_TODAY',
          displayTotal: 24.99,
          displayCurrency: 'EUR',
        })}
      />,
    );
    expect(screen.getByText('€24.99')).toBeInTheDocument();
    expect(screen.getByText(/confirmed today/i)).toBeInTheDocument();
  });

  it('LAST_CONFIRMED_WITH_RECENT_FAILURE preserves yesterday price + shows failure reason', () => {
    render(
      <MarketplaceSnapshotBadge
        row={row({
          displayState: 'LAST_CONFIRMED_WITH_RECENT_FAILURE',
          displayTotal: 30.0,
          displayCurrency: 'EUR',
          displayCheckedAt: '2026-05-12T10:00:00Z',
          displayFailureReason: 'LOCALE_PATTERN_MISS',
        })}
      />,
    );
    // Preservation invariant: yesterday's price must be on screen.
    expect(screen.getByText('€30.00')).toBeInTheDocument();
    expect(screen.getByText(/last confirmed/i)).toBeInTheDocument();
    expect(screen.getByText(/LOCALE_PATTERN_MISS/)).toBeInTheDocument();
  });

  it('LAST_CONFIRMED_STALE renders the price with explicit outdated marker', () => {
    render(
      <MarketplaceSnapshotBadge
        row={row({
          displayState: 'LAST_CONFIRMED_STALE',
          displayTotal: 15.5,
          displayCurrency: 'EUR',
          displayCheckedAt: '2025-04-01T10:00:00Z',
        })}
      />,
    );
    expect(screen.getByText('€15.50')).toBeInTheDocument();
    expect(screen.getByText(/outdated/i)).toBeInTheDocument();
  });

  it('UNAVAILABLE does NOT fall through to a stored lastConfirmed price', () => {
    // Per INV-SNAPSHOT-001: if today proves no Malta delivery, the prior
    // confirmed price must NOT be displayed — it would mislead the user
    // into thinking the item is still purchasable.
    render(
      <MarketplaceSnapshotBadge
        row={row({
          displayState: 'UNAVAILABLE',
          displayTotal: null,
          displayShipping: null,
        })}
      />,
    );
    expect(screen.getByText(/not deliverable to malta/i)).toBeInTheDocument();
    expect(screen.queryByText(/€/)).not.toBeInTheDocument();
  });

  it('FAILED_NO_PRIOR_CONFIRMED surfaces failure reason, never invents a price', () => {
    render(
      <MarketplaceSnapshotBadge
        row={row({
          displayState: 'FAILED_NO_PRIOR_CONFIRMED',
          displayFailureReason: 'LOCALE_PATTERN_MISS',
        })}
      />,
    );
    expect(screen.getByText(/price unavailable/i)).toBeInTheDocument();
    expect(screen.getByText(/LOCALE_PATTERN_MISS/)).toBeInTheDocument();
  });

  it('NEVER_CHECKED renders explicit queued message, not a fake loading state', () => {
    render(<MarketplaceSnapshotBadge row={row({ displayState: 'NEVER_CHECKED' })} />);
    expect(screen.getByText(/not checked yet/i)).toBeInTheDocument();
    expect(screen.getByText(/queued/i)).toBeInTheDocument();
  });

  it('never shows "Free" or "Free shipping" for non-confirmed states', () => {
    // UX Copy Rules forbid claiming free shipping outside of confirmed states.
    const states: Array<MarketplaceDisplayRow['displayState']> = [
      'LAST_CONFIRMED_WITH_RECENT_FAILURE',
      'LAST_CONFIRMED_STALE',
      'UNAVAILABLE',
      'NEVER_CHECKED',
      'FAILED_NO_PRIOR_CONFIRMED',
    ];
    for (const state of states) {
      const { unmount } = render(
        <MarketplaceSnapshotBadge
          row={row({
            displayState: state,
            displayTotal: 0,
            displayShipping: 0,
            displayCurrency: 'EUR',
          })}
        />,
      );
      expect(screen.queryByText(/^free$/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/free shipping/i)).not.toBeInTheDocument();
      unmount();
    }
  });
});
