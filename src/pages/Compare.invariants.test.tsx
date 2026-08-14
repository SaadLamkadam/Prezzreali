import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Compare from '@/pages/Compare';

const searchProductsMock = vi.fn();
const searchQueryMock = vi.fn();

// Stub products API so useProducts resolves immediately to an empty list.
vi.mock('@/lib/api', () => ({
  productsApi: { list: vi.fn(async () => []) },
  searchApi: { query: (...args: unknown[]) => searchQueryMock(...args) },
  affiliateApi: { getRedirectUrl: () => '' },
  alertsApi: { create: vi.fn() },
  auth: { me: vi.fn(async () => null), isAuthenticated: () => false },
}));

vi.mock('@/components/IngestByUrl', () => ({
  IngestByUrl: () => <div data-testid="ingest-by-url" />,
}));

vi.mock('@/components/Header', () => ({
  Header: () => <div data-testid="header" />,
}));

vi.mock('@/components/Footer', () => ({
  Footer: () => <div data-testid="footer" />,
}));

vi.mock('@/components/SearchBar', () => ({
  SearchBar: () => <div data-testid="searchbar" />,
}));

vi.mock('@/components/PriceComparisonTable', () => ({
  PriceComparisonTable: () => <div data-testid="price-table" />,
}));

vi.mock('@/components/ProductAlertSignup', () => ({
  ProductAlertSignup: () => <div data-testid="product-alert-signup" />,
}));

vi.mock('@/components/AmazonSearchFallback', () => ({
  AmazonSearchFallback: () => <div data-testid="amazon-search-fallback" />,
}));

vi.mock('@/components/ProductFacets', () => ({
  ProductFacets: () => <div data-testid="product-facets" />,
  generateFacetsFromProducts: () => [],
}));

vi.mock('@/components/DiscoveryTransition', () => ({
  DiscoveryTransition: () => <div data-testid="discovery-transition" />,
}));

vi.mock('@/components/DiscoveryExploration', () => ({
  DiscoveryExploration: () => <div data-testid="discovery-exploration" />,
}));

vi.mock('@/lib/analyticsTracker', () => ({
  trackDiscoverySearch: vi.fn(),
  trackExplorationView: vi.fn(),
  trackModelSelection: vi.fn(),
  trackTransitionStart: vi.fn(),
  trackTransitionComplete: vi.fn(),
  trackComparisonView: vi.fn(),
  trackDiscoveryError: vi.fn(),
}));

vi.mock('@/lib/searchScoring', () => ({
  searchProducts: (...args: unknown[]) => searchProductsMock(...args),
  filterRelevantResults: vi.fn(() => []),
  getMatchQualityLabel: vi.fn(() => null),
  getDimensionMismatchMessage: vi.fn(() => null),
  queryHasDimensions: vi.fn(() => false),
  extractDimensions: vi.fn(() => ({})),
}));

function renderCompareWithQuery(query: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[`/compare?q=${encodeURIComponent(query)}`]}>
        <Routes>
          <Route path="/compare" element={<Compare />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('Compare UX Safety Invariants', () => {
  beforeEach(() => {
    searchProductsMock.mockReset();
    searchQueryMock.mockReset();
    searchQueryMock.mockResolvedValue({ mode: 'amazon-search', query: '', products: [] });
  });

  it('generic queries fall back to Amazon search links without crashing', async () => {
    searchProductsMock.mockReturnValue([]);
    renderCompareWithQuery('iphone');

    await waitFor(() => {
      expect(screen.getByTestId('amazon-search-fallback')).toBeInTheDocument();
    });

    expect(searchQueryMock).toHaveBeenCalledWith('iphone', undefined, undefined, undefined);
    expect(screen.queryByTestId('compact-offer-card')).not.toBeInTheDocument();
  });

  it('alerts are disabled for generic queries', async () => {
    searchProductsMock.mockReturnValue([]);
    renderCompareWithQuery('macbook');

    await waitFor(() => {
      expect(screen.getByTestId('amazon-search-fallback')).toBeInTheDocument();
    });

    expect(screen.queryByTestId('product-alert-signup')).not.toBeInTheDocument();
  });

  it("no 'no products found' message for category searches", async () => {
    searchProductsMock.mockReturnValue([]);
    renderCompareWithQuery('ipad');

    await waitFor(() => {
      expect(screen.getByTestId('amazon-search-fallback')).toBeInTheDocument();
    });

    expect(
      screen.queryByText(/No products found matching/i)
    ).not.toBeInTheDocument();
  });
});
