import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { Product } from '@/types/product';
import { FeaturedDeals } from './FeaturedDeals';

const useProductsMock = vi.fn();

vi.mock('@/hooks/useProducts', () => ({
  useProducts: (...args: unknown[]) => useProductsMock(...args),
}));

vi.mock('@/lib/i18n/LocaleContext', () => ({
  useLocale: () => ({
    t: (key: string, params?: Record<string, unknown>) => {
      const map: Record<string, string> = {
        'deals.badge': 'Verified Malta delivery',
        'deals.title': 'Recently checked offers',
        'deals.subtitle': 'Fast scan of delivered Amazon offers.',
        'deals.tabAll': 'All',
        'deals.savings': `Save €${params?.amount}`,
        'deals.marketplaceOne': '1 confirmed marketplace',
        'deals.marketplaceMany': `${params?.count} confirmed marketplaces`,
        'deals.compareN': `Compare ${params?.count} prices`,
        'category.Electronics': 'Electronics',
        'category.Computers': 'Computers',
        'category.Gaming': 'Gaming',
        'category.Home & Kitchen': 'Home & Kitchen',
        'category.Clothing': 'Clothing',
        'category.Beauty': 'Beauty',
        'category.Sports': 'Sports',
        'category.Health': 'Health',
        'category.Books': 'Books',
        'category.Toys': 'Toys',
        'category.Baby': 'Baby',
        'category.Pets': 'Pets',
        'category.Watches': 'Watches',
        'category.Office': 'Office',
      };
      return map[key] ?? key;
    },
    locale: 'en',
  }),
}));

vi.mock('@/components/ProductCard', () => ({
  ProductCard: () => <div data-testid="product-card" />,
}));

function product(asin: string, category: Product['category']): Product {
  return {
    asin,
    canonicalTitle: `Product ${asin}`,
    canonicalImage: `https://example.com/${asin}.jpg`,
    category,
    prices: [
      {
        marketplace: 'DE',
        basePrice: 100,
        shippingPrice: 5,
        totalPrice: 105,
        currency: '€',
        availabilityStatus: 'available',
        deliveryEstimate: '3 days',
        affiliateUrl: null,
        lastChecked: new Date(),
        needsHydration: false,
        shippingPriceSource: 'confirmed',
      },
    ],
  } as unknown as Product;
}

function renderDeals() {
  return render(
    <MemoryRouter>
      <FeaturedDeals />
    </MemoryRouter>,
  );
}

describe('FeaturedDeals density', () => {
  it('renders CompactOfferCard instead of ProductCard', () => {
    useProductsMock.mockReturnValue({
      data: [product('B0DENSE001', 'Electronics')],
      isLoading: false,
      isError: false,
    });

    renderDeals();

    expect(screen.getAllByTestId('compact-offer-card')).toHaveLength(1);
    expect(screen.queryByTestId('product-card')).not.toBeInTheDocument();
  });

  it('uses a desktop-capable dense grid', () => {
    useProductsMock.mockReturnValue({
      data: [product('B0DENSE001', 'Electronics')],
      isLoading: false,
      isError: false,
    });

    renderDeals();

    const grid = screen.getByTestId('compact-offer-card').parentElement;
    expect(grid?.className).toContain('lg:grid-cols-4');
    expect(grid?.className).toContain('2xl:grid-cols-5');
  });

  it('does not render empty category tabs', () => {
    // Products must have titles that match the keyword-based virtual tabs
    const laptopProduct = { ...product('B0DENSE001', 'Electronics'), title: 'Dell XPS 15 Laptop 2024', canonicalTitle: 'Dell XPS 15 Laptop' };
    const gamingProduct = { ...product('B0DENSE002', 'Gaming'), title: 'Gaming Controller for Xbox', canonicalTitle: 'Gaming Controller' };
    useProductsMock.mockReturnValue({
      data: [laptopProduct, gamingProduct],
      isLoading: false,
      isError: false,
    });

    renderDeals();

    expect(screen.getByRole('tab', { name: 'All' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Laptops' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Gaming' })).toBeInTheDocument();
    // Tabs with no matching products must not appear
    expect(screen.queryByRole('tab', { name: 'Phones' })).not.toBeInTheDocument();
  });
});
