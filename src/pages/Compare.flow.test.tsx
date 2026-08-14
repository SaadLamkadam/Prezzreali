/**
 * Integration tests for every Compare.tsx user-search flow.
 *
 * Each test exercises a real path the user can hit:
 *   1. Type a keyword       → live search returns products → render
 *   2. Switch keyword       → results swap to the new brand
 *   3. Paste an ASIN        → instant catalog match
 *   4. Paste an Amazon URL  → ASIN extracted, catalog match
 *   5. Unknown query        → empty live results, fallback shown
 *
 * If any of these regress, this suite catches it before the user does.
 */

import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TooltipProvider } from '@/components/ui/tooltip';
import Compare from '@/pages/Compare';
import type { Product } from '@/types/product';

const productsListMock = vi.fn();
const searchQueryMock = vi.fn();

vi.mock('@/lib/api', () => ({
  productsApi: { list: (...args: unknown[]) => productsListMock(...args) },
  searchApi: { query: (...args: unknown[]) => searchQueryMock(...args) },
  affiliateApi: { getRedirectUrl: () => '' },
  alertsApi: { create: vi.fn() },
  auth: { me: vi.fn(async () => null), isAuthenticated: () => false },
}));

vi.mock('@/components/Header', () => ({ Header: () => <div data-testid="header" /> }));
vi.mock('@/components/Footer', () => ({ Footer: () => <div data-testid="footer" /> }));
vi.mock('@/components/IngestByUrl', () => ({
  IngestByUrl: () => <div data-testid="ingest-by-url" />,
}));
vi.mock('@/components/AmazonSearchFallback', () => ({
  AmazonSearchFallback: () => <div data-testid="amazon-search-fallback" />,
}));
vi.mock('@/components/CompactOfferCard', () => ({
  CompactOfferCard: ({ product }: { product: Product }) => (
    <div data-testid="compact-offer-card" data-asin={product.asin}>
      {product.canonicalTitle}
    </div>
  ),
}));
vi.mock('@/components/ProductAlertSignup', () => ({
  ProductAlertSignup: () => <div data-testid="alert-signup" />,
}));
vi.mock('@/components/ProductFacets', () => ({
  ProductFacets: () => <div />,
  generateFacetsFromProducts: () => [],
}));
vi.mock('@/components/DiscoveryTransition', () => ({
  DiscoveryTransition: () => <div />,
}));
vi.mock('@/components/DiscoveryExploration', () => ({
  DiscoveryExploration: () => <div />,
}));

function mkProduct(asin: string, title: string): Product {
  return {
    id: asin,
    asin,
    canonicalTitle: title,
    canonicalImage: 'https://example.com/img.jpg',
    category: 'Electronics',
    prices: [
      {
        marketplace: 'DE',
        basePrice: 100,
        shippingPrice: 5,
        totalPrice: 105,
        currency: '€',
        availabilityStatus: 'available',
        deliveryEstimate: '3-5 days',
        affiliateUrl: `https://amazon.de/dp/${asin}?tag=mt010203-21`,
        lastChecked: '2026-04-27T10:00:00Z' as unknown as Date,
      },
    ],
  };
}

function renderAt(path: string) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/compare" element={<Compare />} />
            <Route path="/product/:asin" element={<LocationProbe />} />
          </Routes>
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>
  );
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}</div>;
}

beforeEach(() => {
  productsListMock.mockReset();
  searchQueryMock.mockReset();
  productsListMock.mockResolvedValue([]); // empty catalog by default
});

describe('Compare flow — search cases', () => {
  it('typing a keyword shows live results once they resolve', async () => {
    searchQueryMock.mockResolvedValue({
      mode: 'scraped-live',
      query: 'kindle',
      products: [mkProduct('B0CFPWLGF2', 'Amazon Kindle Paperwhite (16GB)')],
    });

    renderAt('/compare?q=kindle');

    await waitFor(() => {
      const cards = screen.queryAllByTestId('compact-offer-card');
      expect(cards.length).toBeGreaterThan(0);
    });
    expect(screen.getByText(/Amazon Kindle Paperwhite/)).toBeDefined();
  });

  it('switching brand mid-flow swaps results (iphone → samsung)', async () => {
    searchQueryMock.mockImplementation(async (q: string) => {
      if (q === 'iphone') {
        return {
          mode: 'scraped-live',
          query: 'iphone',
          products: [mkProduct('IPHONE12345', 'Apple iPhone 15 (128GB) - Black')],
        };
      }
      if (q === 'samsung') {
        return {
          mode: 'scraped-live',
          query: 'samsung',
          products: [mkProduct('SAMSUNG12345', 'Samsung Galaxy S24 Ultra')],
        };
      }
      return { mode: 'amazon-search', query: q, products: [] };
    });

    const { unmount } = renderAt('/compare?q=iphone');
    await waitFor(() => expect(screen.getByText(/iPhone 15/)).toBeDefined());
    unmount();

    renderAt('/compare?q=samsung');
    await waitFor(() => expect(screen.getByText(/Samsung Galaxy/)).toBeDefined());
    expect(screen.queryByText(/iPhone 15/)).toBeNull();
  });

  it('pasted ASIN redirects to the product identity route', async () => {
    productsListMock.mockResolvedValue([mkProduct('B0CHWV5HTM', 'Apple iPhone 15 (128GB)')]);

    renderAt('/compare?q=B0CHWV5HTM');

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/product/b0chwv5htm'));
    expect(searchQueryMock).not.toHaveBeenCalled();
  });

  it('pasted Amazon URL extracts ASIN and redirects to the product identity route', async () => {
    productsListMock.mockResolvedValue([mkProduct('B0CHWV5HTM', 'Apple iPhone 15 (128GB)')]);

    renderAt('/compare?q=' + encodeURIComponent('https://www.amazon.de/dp/B0CHWV5HTM'));

    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent('/product/b0chwv5htm'));
    expect(searchQueryMock).not.toHaveBeenCalled();
  });

  it('unknown query falls back to Amazon-search affiliate links', async () => {
    searchQueryMock.mockResolvedValue({
      mode: 'amazon-search',
      query: 'totallyunknownproductxyz',
      products: [],
      marketplaceLinks: [
        { marketplace: 'DE', url: 'https://amazon.de/s?k=x', hasAffiliateTag: true },
      ],
    });

    renderAt('/compare?q=totallyunknownproductxyz');

    await waitFor(() => {
      expect(screen.getByTestId('amazon-search-fallback')).toBeDefined();
      expect(screen.getByTestId('ingest-by-url')).toBeDefined();
    });
    expect(screen.queryAllByTestId('compact-offer-card')).toHaveLength(0);
  });

  it('renders card when a row needsHydration (no delivery verification UX in V1)', async () => {
    const product = mkProduct('B0CFPWLGF2', 'Amazon Kindle Paperwhite (16GB)');
    product.prices[0].needsHydration = true;
    searchQueryMock.mockResolvedValue({
      mode: 'scraped-live',
      query: 'kindle',
      products: [product],
    });

    renderAt('/compare?q=kindle');

    // V1: delivery verification UX is removed. A product with needsHydration
    // has no confirmed Malta delivery rows, so it renders as CatalogMatchCard.
    // No "Verifying Malta delivery" text is shown.
    await waitFor(() => {
      expect(screen.getByTestId('catalog-match-card')).toBeDefined();
    });
    expect(screen.queryByText(/Verifying Malta delivery/i)).toBeNull();
  });

  it('does not show hydration banner when all rows are confirmed', async () => {
    searchQueryMock.mockResolvedValue({
      mode: 'scraped-live',
      query: 'kindle',
      products: [mkProduct('B0CFPWLGF2', 'Amazon Kindle Paperwhite (16GB)')],
    });

    renderAt('/compare?q=kindle');

    await waitFor(() => expect(screen.getByTestId('compact-offer-card')).toBeDefined());
    expect(screen.queryByText(/Verifying Malta delivery/i)).toBeNull();
  });
});
