/**
 * Cache-ahead-of-demand UX contract.
 *
 * The chip is the visible promise that we already had answers ready when
 * the user arrived. These tests lock the contract:
 *   - Show "Updated N min ago" with the right unit.
 *   - Show "refreshing…" only while a silent refetch is in flight.
 *   - Render nothing when freshness is unknown (don't lie about cached data
 *     for a fresh scrape).
 */

import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CacheFreshnessChip } from './CacheFreshnessChip';

vi.mock('@/lib/i18n/LocaleContext', () => ({
  useLocale: () => ({
    locale: 'en',
    t: (key: string, vars?: Record<string, string>) => {
      if (key === 'cache.justNow') return 'just now';
      if (key === 'cache.minutesAgo') return `${vars?.n} min ago`;
      if (key === 'cache.hoursAgo') return `${vars?.n} h ago`;
      if (key === 'cache.refreshing') return 'refreshing…';
      if (key === 'cache.updated') return `Updated ${vars?.age}`;
      return key;
    },
  }),
}));

describe('CacheFreshnessChip', () => {
  it('renders "just now" for ages under 60s', () => {
    render(<CacheFreshnessChip cacheAgeSeconds={30} cachedAt="2026-04-29T08:00:00Z" />);
    expect(screen.getByText(/Updated just now/)).toBeDefined();
  });

  it('renders "N min ago" for sub-hour ages', () => {
    render(<CacheFreshnessChip cacheAgeSeconds={11 * 60} cachedAt="2026-04-29T08:00:00Z" />);
    expect(screen.getByText(/Updated 11 min ago/)).toBeDefined();
  });

  it('renders "N h ago" for hour-scale ages', () => {
    render(<CacheFreshnessChip cacheAgeSeconds={2 * 60 * 60 + 5 * 60} cachedAt="2026-04-29T08:00:00Z" />);
    expect(screen.getByText(/Updated 2 h ago/)).toBeDefined();
  });

  it('appends "refreshing…" only when refreshing is true', () => {
    const { rerender } = render(
      <CacheFreshnessChip cacheAgeSeconds={120} cachedAt="2026-04-29T08:00:00Z" refreshing={false} />
    );
    expect(screen.queryByText(/refreshing/)).toBeNull();

    rerender(
      <CacheFreshnessChip cacheAgeSeconds={120} cachedAt="2026-04-29T08:00:00Z" refreshing={true} />
    );
    expect(screen.getByText(/refreshing…/)).toBeDefined();
  });

  it('renders nothing when freshness is unknown — never fakes a cached badge for live scrapes', () => {
    const { container } = render(<CacheFreshnessChip />);
    expect(container.firstChild).toBeNull();
  });
});
