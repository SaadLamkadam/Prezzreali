import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Product } from '@/types/product';
import { TooltipProvider } from '@/components/ui/tooltip';
import ProductPage from './Product';

const productGetMock = vi.fn();

vi.mock('@/components/Header', () => ({ Header: () => <div data-testid="header" /> }));
vi.mock('@/components/Footer', () => ({ Footer: () => <div data-testid="footer" /> }));
vi.mock('@/components/SEOHead', () => ({ SEOHead: () => null }));
vi.mock('@/components/JsonLd', () => ({ JsonLd: () => null }));
vi.mock('@/lib/affiliateApi', () => ({
  generateBatchAffiliateUrls: vi.fn(async () => ({})),
}));
vi.mock('@/lib/api/products', () => ({
  productsApi: {
    get: (...args: unknown[]) => productGetMock(...args),
    rehydrate: vi.fn(),
    ingest: vi.fn(),
  },
}));
vi.mock('@/lib/api', () => ({
  productsApi: {
    get: (...args: unknown[]) => productGetMock(...args),
    rehydrate: vi.fn(),
    ingest: vi.fn(),
  },
}));
vi.mock('@/lib/i18n/LocaleContext', () => ({
  useLocale: () => ({
    locale: 'en',
    t: (key: string, params?: Record<string, unknown>) => {
      const map: Record<string, string> = {
        'card.markets': 'markets',
        'card.fromPrefix': 'FROM',
        'table.price': 'PRICE',
        'table.total': 'TOTAL',
        'table.free': 'Free',
        'table.checking': 'Checking',
        'table.totalAtCheckout': '+ shipping at checkout',
        'table.confirming': 'Confirming',
        'table.buyNow': 'Open on Amazon',
        'table.unverifiedMarkets': `Delivery not confirmed for ${params?.markets}`,
        'filters.condition': 'Condition',
      };
      return map[key] ?? key;
    },
  }),
}));

function makeProduct(overrides?: Partial<Product>): Product {
  return {
    id: 'B0PRODCT01',
    asin: 'B0PRODCT01',
    canonicalTitle: 'Apple iPhone Test Product',
    canonicalImage: 'https://example.com/iphone.jpg',
    category: 'Electronics',
    prices: [
      {
        marketplace: 'DE',
        basePrice: 100,
        shippingPrice: 8,
        totalPrice: 108,
        currency: '€',
        availabilityStatus: 'available',
        deliveryEstimate: '8 days',
        affiliateUrl: 'https://amazon.de/dp/B0PRODCT01',
        lastChecked: new Date(),
        needsHydration: false,
        shippingPriceSource: 'confirmed',
        freshnessScore: 'fresh',
        ageMinutes: 5,
      },
      {
        marketplace: 'IT',
        basePrice: 99,
        shippingPrice: null,
        totalPrice: null,
        currency: '€',
        availabilityStatus: 'available',
        deliveryEstimate: '3 days',
        affiliateUrl: 'https://amazon.it/dp/B0PRODCT01',
        lastChecked: new Date(),
        needsHydration: true,
        shippingPriceSource: 'missing',
        verificationTier: 'pending',
      },
      {
        marketplace: 'FR',
        basePrice: null,
        shippingPrice: null,
        totalPrice: null,
        currency: '€',
        availabilityStatus: 'not_sold_here',
        deliveryEstimate: null,
        affiliateUrl: null,
        lastChecked: new Date(),
        needsHydration: false,
      },
    ],
    ...overrides,
  };
}

function renderProduct(path = '/product/b0prodct01') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path="/product/:asin" element={<ProductPage />} />
            <Route path="/compare" element={<div>Generic compare page</div>} />
          </Routes>
        </MemoryRouter>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

describe('Product decision route', () => {
  beforeEach(() => {
    productGetMock.mockReset();
  });

  it('renders a full product decision page for a known ASIN', async () => {
    productGetMock.mockResolvedValue(makeProduct());
    renderProduct();

    expect(await screen.findByRole('heading', { level: 1, name: /Apple iPhone Test Product/i })).toBeInTheDocument();
    expect(screen.getByText(/Lowest listed price/i)).toBeInTheDocument();
    expect(screen.queryByText(/0 matches/i)).not.toBeInTheDocument();
  });

  it('shows marketplace rows for DE, IT, FR, and ES including missing offers', async () => {
    productGetMock.mockResolvedValue(makeProduct());
    renderProduct();

    expect(await screen.findByText('Amazon.de')).toBeInTheDocument();
    expect(screen.getByText('Amazon.it')).toBeInTheDocument();
    expect(screen.getByText('Amazon.fr')).toBeInTheDocument();
    expect(screen.getByText('Amazon.es')).toBeInTheDocument();
    // ES row has no price — shows placeholder
    expect(screen.getByText(/No offer found yet/i)).toBeInTheDocument();
  });

  it('shows base price and freshness for marketplace rows — no delivery labels in V1', async () => {
    productGetMock.mockResolvedValue(makeProduct());
    renderProduct();

    await screen.findByText('Amazon.de');
    expect(screen.getAllByText(/€100/).length).toBeGreaterThan(0);
    // V1: delivery/confidence labels are not shown — Hagglezon model
    expect(screen.queryByText(/Confirmed — delivery included/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Confirmed delivery/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Delivery not confirmed/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Estimated total/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/CONFIRMED_TOTAL/)).not.toBeInTheDocument();
    // Freshness is still shown
    expect(screen.getAllByText(/Checked/i).length).toBeGreaterThan(0);
  });

  it('renders missing-catalog state for an unknown ASIN without generic 0 matches', async () => {
    productGetMock.mockRejectedValue(new Error('Product not found'));
    renderProduct('/product/b0missng01');

    expect(await screen.findByText(/This product is not in our catalog yet/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Add to tracking/i })).toBeInTheDocument();
    expect(screen.queryByText(/0 matches/i)).not.toBeInTheDocument();
  });

  it('renders invalid-ASIN state before searching', async () => {
    renderProduct('/product/not-a-valid-product');

    expect(await screen.findByText(/does not look like a valid Amazon ASIN/i)).toBeInTheDocument();
    await waitFor(() => expect(productGetMock).not.toHaveBeenCalled());
  });

  it('renders lookup-failed state with retryable copy', async () => {
    productGetMock.mockRejectedValue(new Error('Database unavailable'));
    renderProduct('/product/b0prodct01');

    expect(await screen.findByText(/We could not check this product right now/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Back/i })).toBeInTheDocument();
  });

  // Regression: B0FKNNRJW2 P0 crash on /product/b0fknnrjw2. API returned
  // IT + ES rows in shape { availabilityStatus: 'no_malta_shipping',
  // basePrice/shippingPrice/totalPrice: null, no shippingPriceSource,
  // no verificationTier, no affiliateUrl, no deliveryEstimate,
  // no ageMinutes, source: 'offer-listing', offerCount: 0 }. Page must
  // render without throwing and show "Unavailable to Malta" for those rows.
  it('renders no_malta_shipping rows with all price fields null + missing source markers', async () => {
    const product: Product = {
      id: 'B0FKNNRJW2',
      asin: 'B0FKNNRJW2',
      canonicalTitle: 'Cecotec Air Fryer 9L',
      canonicalImage: 'https://example.com/airfryer.jpg',
      category: 'Home & Kitchen',
      prices: [
        {
          marketplace: 'DE',
          basePrice: 75.55,
          shippingPrice: 4.42,
          totalPrice: 79.97,
          currency: '€',
          availabilityStatus: 'available',
          deliveryEstimate: '54 days',
          affiliateUrl: 'https://amazon.de/dp/B0FKNNRJW2',
          lastChecked: new Date(),
          needsHydration: false,
          shippingPriceSource: 'confirmed',
          freshnessScore: 'fresh',
          ageMinutes: 5,
        },
        {
          marketplace: 'IT',
          basePrice: null,
          shippingPrice: null,
          totalPrice: null,
          currency: '€',
          availabilityStatus: 'no_malta_shipping',
          lastChecked: new Date(),
          needsHydration: false,
          // intentionally NO shippingPriceSource, NO verificationTier,
          // NO ageMinutes — matches the live API response shape that
          // crashed the page. deliveryEstimate/affiliateUrl get the
          // type-required nulls so this still compiles strictly.
          deliveryEstimate: null,
          affiliateUrl: null,
        },
        {
          marketplace: 'FR',
          basePrice: 74.92,
          shippingPrice: null,
          totalPrice: null,
          currency: '€',
          availabilityStatus: 'available',
          deliveryEstimate: '10 days',
          affiliateUrl: 'https://amazon.fr/dp/B0FKNNRJW2',
          lastChecked: new Date(),
          needsHydration: false,
          shippingPriceSource: 'checkout-only',
          ageMinutes: 7,
        },
        {
          marketplace: 'ES',
          basePrice: null,
          shippingPrice: null,
          totalPrice: null,
          currency: '€',
          availabilityStatus: 'no_malta_shipping',
          lastChecked: new Date(),
          needsHydration: false,
          deliveryEstimate: null,
          affiliateUrl: null,
        },
      ],
    };
    productGetMock.mockResolvedValue(product);
    renderProduct('/product/b0fknnrjw2');

    expect(await screen.findByRole('heading', { level: 1, name: /Cecotec Air Fryer/i })).toBeInTheDocument();
    // V1: no delivery labels — rows show price dash and freshness only
    expect(screen.queryByText(/Unavailable to Malta/i)).not.toBeInTheDocument();
    expect(screen.getByText('Amazon.de')).toBeInTheDocument();
    expect(screen.getByText('Amazon.it')).toBeInTheDocument();
    expect(screen.getByText('Amazon.fr')).toBeInTheDocument();
    expect(screen.getByText('Amazon.es')).toBeInTheDocument();
  });

  // Regression: productLd JSON-LD generator must filter rows whose totalPrice
  // or shippingPrice is undefined (not present on object) AND null. Earlier
  // version used `p.totalPrice !== null` which lets undefined slip past the
  // type predicate; the subsequent `.toFixed(2)` then throws.
  it('does not throw on JSON-LD generation when price fields are absent', async () => {
    const product: Product = {
      id: 'B0FKNNRJW2',
      asin: 'B0FKNNRJW2',
      canonicalTitle: 'Cecotec Air Fryer 9L',
      canonicalImage: 'https://example.com/airfryer.jpg',
      category: 'Home & Kitchen',
      prices: [
        // Pathological row: availabilityStatus 'available' but the totalPrice
        // and shippingPrice fields are entirely absent (not even null).
        {
          marketplace: 'IT',
          currency: '€',
          availabilityStatus: 'available',
          lastChecked: new Date(),
          needsHydration: false,
        } as unknown as Product['prices'][number],
      ],
    };
    productGetMock.mockResolvedValue(product);
    renderProduct('/product/b0fknnrjw2');

    // If filter is correct, no .toFixed call hits undefined → no crash.
    expect(await screen.findByRole('heading', { level: 1, name: /Cecotec Air Fryer/i })).toBeInTheDocument();
  });
});
