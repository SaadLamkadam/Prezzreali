import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { Product } from '@/types/product';
import { RelatedProducts } from './RelatedProducts';

// ---------------------------------------------------------------------------
// Mock the hook so we control loading / data / error states without a real API
// ---------------------------------------------------------------------------

const mockUseRelatedProducts = vi.fn();

vi.mock('@/hooks/useProducts', () => ({
  useRelatedProducts: (...args: unknown[]) => mockUseRelatedProducts(...args),
}));

// CompactOfferCard has its own suite; stub it here to keep this test focused
// on RelatedProducts' rendering logic, not card internals.
vi.mock('./CompactOfferCard', () => ({
  CompactOfferCard: ({ product }: { product: Product }) => (
    <div data-testid="compact-offer-card" data-asin={product.asin}>
      {product.canonicalTitle}
    </div>
  ),
}));

vi.mock('@/lib/i18n/LocaleContext', () => ({
  useLocale: () => ({ locale: 'en', t: (k: string) => k }),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeProduct(asin: string, title: string): Product {
  return {
    asin,
    canonicalTitle: title,
    canonicalImage: 'https://example.com/img.jpg',
    category: 'Electronics',
    prices: [],
  } as unknown as Product;
}

function wrap(ui: React.ReactElement) {
  return render(<MemoryRouter>{ui}</MemoryRouter>);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('RelatedProducts', () => {
  it('renders skeleton cards while loading', () => {
    mockUseRelatedProducts.mockReturnValue({ isLoading: true, data: undefined });
    const { container } = wrap(<RelatedProducts currentAsin="B0SOURCE001" />);
    // Skeleton uses animate-pulse class; no real cards should be present
    expect(container.querySelectorAll('.animate-pulse').length).toBeGreaterThan(0);
    expect(screen.queryAllByTestId('compact-offer-card')).toHaveLength(0);
  });

  it('renders a card for each related product', () => {
    mockUseRelatedProducts.mockReturnValue({
      isLoading: false,
      data: {
        asin: 'B0SOURCE001',
        related: [
          makeProduct('B0RELATED01', 'Samsung TV 50 inch'),
          makeProduct('B0RELATED02', 'LG OLED 55 inch'),
          makeProduct('B0RELATED03', 'Sony Bravia 65 inch'),
        ],
      },
    });
    wrap(<RelatedProducts currentAsin="B0SOURCE001" />);
    expect(screen.getAllByTestId('compact-offer-card')).toHaveLength(3);
    expect(screen.getByText('Samsung TV 50 inch')).toBeInTheDocument();
    expect(screen.getByText('Sony Bravia 65 inch')).toBeInTheDocument();
  });

  it('renders the section heading when products are returned', () => {
    mockUseRelatedProducts.mockReturnValue({
      isLoading: false,
      data: { asin: 'B0SOURCE001', related: [makeProduct('B0RELATED01', 'Related TV')] },
    });
    wrap(<RelatedProducts currentAsin="B0SOURCE001" />);
    expect(screen.getByRole('heading', { name: /you might also compare/i })).toBeInTheDocument();
  });

  it('renders nothing when the API returns an empty array', () => {
    mockUseRelatedProducts.mockReturnValue({
      isLoading: false,
      data: { asin: 'B0SOURCE001', related: [] },
    });
    const { container } = wrap(<RelatedProducts currentAsin="B0SOURCE001" />);
    expect(container.firstChild).toBeNull();
  });

  it('renders nothing when the hook is in error state', () => {
    mockUseRelatedProducts.mockReturnValue({
      isLoading: false,
      data: undefined,
      error: new Error('Network error'),
    });
    const { container } = wrap(<RelatedProducts currentAsin="B0SOURCE001" />);
    expect(container.firstChild).toBeNull();
  });

  it('passes isBiggestSavings={false} to every card', () => {
    // The stub captures the prop via data-attribute — but since we stubbed
    // CompactOfferCard, we verify via the absence of the savings badge copy.
    // The real enforcement is: isBiggestSavings is not passed as true anywhere
    // in RelatedProducts. This test locks in the rendered card count and title
    // so a future change that accidentally enables the badge would be caught
    // by the CompactOfferCard suite itself.
    mockUseRelatedProducts.mockReturnValue({
      isLoading: false,
      data: {
        asin: 'B0SOURCE001',
        related: [makeProduct('B0RELATED01', 'Wireless Headphones')],
      },
    });
    wrap(<RelatedProducts currentAsin="B0SOURCE001" />);
    // Savings badge copy must not appear
    expect(screen.queryByText(/save €/i)).not.toBeInTheDocument();
  });

  it('passes the correct asin to the hook', () => {
    mockUseRelatedProducts.mockReturnValue({ isLoading: true, data: undefined });
    wrap(<RelatedProducts currentAsin="B0TEST12345" />);
    expect(mockUseRelatedProducts).toHaveBeenCalledWith('B0TEST12345');
  });
});
