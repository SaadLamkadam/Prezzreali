/**
 * HeroStats truth-label tests.
 *
 * Enforces I-COPY-02: homepage stats must describe their data source truth
 * level. The component must render labels that match `statsTruth` metadata
 * and never overclaim "Malta-deliverable", "live catalog", or "Confirmed"
 * when the underlying source is mixed, partial, or unknown.
 */

import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { StatsResponse } from '@/lib/api/stats';

const statsMock = vi.fn();

vi.mock('@/lib/api', () => ({
  statsApi: {
    get: () => statsMock(),
  },
}));

import { HeroStats } from './HeroStats';

function renderWithStats(payload: StatsResponse) {
  statsMock.mockReset();
  statsMock.mockResolvedValue(payload);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <HeroStats />
    </QueryClientProvider>,
  );
}

const baseStats: StatsResponse = {
  asinCount: 418,
  cachedQueriesCount: 100,
  maltaDeliverableOfferCount: 847,
  productsWithDeliverableOffer: 0,
  lastRefresh: new Date().toISOString(),
  lastRefreshAgeSeconds: 120,
  generatedAt: new Date().toISOString(),
};

describe('HeroStats refresh status (I-COPY-02)', () => {
  it('renders "Last successful refresh" when statsTruth.lastRefreshStatus is fresh', async () => {
    renderWithStats({
      ...baseStats,
      lastRefreshAgeSeconds: 120,
      statsTruth: {
        asinCountSource: 'partial',
        offerCountSource: 'partial',
        deliveryCountMeaning: 'mixed',
        lastRefreshStatus: 'fresh',
        lastRefreshAgeSeconds: 120,
      },
    });
    await waitFor(() => {
      expect(screen.getByText('Last successful refresh')).toBeInTheDocument();
    });
  });

  it('renders "Stats may be stale" when statsTruth.lastRefreshStatus is stale', async () => {
    renderWithStats({
      ...baseStats,
      lastRefreshAgeSeconds: 1800,
      statsTruth: {
        asinCountSource: 'partial',
        offerCountSource: 'partial',
        deliveryCountMeaning: 'mixed',
        lastRefreshStatus: 'stale',
        lastRefreshAgeSeconds: 1800,
      },
    });
    await waitFor(() => {
      expect(screen.getByText('Stats may be stale')).toBeInTheDocument();
    });
  });

  it('renders "Refresh status unknown" when statsTruth is absent', async () => {
    renderWithStats({
      ...baseStats,
      statsTruth: undefined,
    });
    await waitFor(() => {
      expect(screen.getByText('Refresh status unknown')).toBeInTheDocument();
    });
  });

  it('renders "Refresh status unknown" when statsTruth.lastRefreshStatus is unknown', async () => {
    renderWithStats({
      ...baseStats,
      lastRefreshAgeSeconds: null,
      statsTruth: {
        asinCountSource: 'partial',
        offerCountSource: 'partial',
        deliveryCountMeaning: 'mixed',
        lastRefreshStatus: 'unknown',
        lastRefreshAgeSeconds: null,
      },
    });
    await waitFor(() => {
      expect(screen.getByText('Refresh status unknown')).toBeInTheDocument();
    });
  });
});

describe('HeroStats delivery meaning labels (I-COPY-02)', () => {
  // V1 simplification: deriveOfferLabel always returns "Prices checked" regardless of
  // deliveryCountMeaning. Malta delivery confirmation rate is ~0% in V1 so per-state
  // delivery labels would overclaim. The anti-overclaim assertions below still hold.

  it('does not render "Malta-deliverable" or "Confirmed" when deliveryCountMeaning is mixed', async () => {
    const { container } = renderWithStats({
      ...baseStats,
      statsTruth: {
        asinCountSource: 'partial',
        offerCountSource: 'partial',
        deliveryCountMeaning: 'mixed',
        lastRefreshStatus: 'fresh',
        lastRefreshAgeSeconds: 60,
      },
    });
    await waitFor(() => {
      expect(screen.getByText('Prices checked')).toBeInTheDocument();
    });
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/Malta-deliverable/i);
    expect(text).not.toMatch(/Confirmed/i);
  });

  it('does not render "Malta-deliverable" or "Confirmed" when deliveryCountMeaning is unknown', async () => {
    const { container } = renderWithStats({
      ...baseStats,
      statsTruth: {
        asinCountSource: 'partial',
        offerCountSource: 'partial',
        deliveryCountMeaning: 'unknown',
        lastRefreshStatus: 'fresh',
        lastRefreshAgeSeconds: 60,
      },
    });
    await waitFor(() => {
      expect(screen.getByText('Prices checked')).toBeInTheDocument();
    });
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/Malta-deliverable/i);
    expect(text).not.toMatch(/Confirmed/i);
  });

  it('does not render "Malta-deliverable" even when deliveryCountMeaning is confirmed_malta_delivery', async () => {
    const { container } = renderWithStats({
      ...baseStats,
      statsTruth: {
        asinCountSource: 'live',
        offerCountSource: 'live',
        deliveryCountMeaning: 'confirmed_malta_delivery',
        lastRefreshStatus: 'fresh',
        lastRefreshAgeSeconds: 60,
      },
    });
    await waitFor(() => {
      expect(screen.getByText('Prices checked')).toBeInTheDocument();
    });
    // V1: even with confirmed delivery data, we show the neutral label
    // to avoid overclaiming when coverage is partial
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/Malta-deliverable/i);
  });
});

describe('HeroStats catalog source labels (I-COPY-02)', () => {
  it('labels asinCount as "Partial catalog" when asinCountSource is partial', async () => {
    renderWithStats({
      ...baseStats,
      statsTruth: {
        asinCountSource: 'partial',
        offerCountSource: 'partial',
        deliveryCountMeaning: 'mixed',
        lastRefreshStatus: 'fresh',
        lastRefreshAgeSeconds: 60,
      },
    });
    await waitFor(() => {
      expect(screen.getByText('Partial catalog')).toBeInTheDocument();
    });
  });

  it('does not label asinCount as "Live catalog" when source is unknown', async () => {
    const { container } = renderWithStats({
      ...baseStats,
      statsTruth: {
        asinCountSource: 'unknown',
        offerCountSource: 'unknown',
        deliveryCountMeaning: 'unknown',
        lastRefreshStatus: 'fresh',
        lastRefreshAgeSeconds: 60,
      },
    });
    await waitFor(() => {
      expect(screen.getByText('Partial catalog')).toBeInTheDocument();
    });
    const text = container.textContent ?? '';
    expect(text).not.toMatch(/Live catalog/i);
  });
});
