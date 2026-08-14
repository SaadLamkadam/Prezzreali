import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { Product } from '@/types/product';
import { ProductCard } from './ProductCard';

const rehydrateMock = vi.fn();
const generateBatchAffiliateUrlsMock = vi.fn();

vi.mock('@/lib/api/products', () => ({
  productsApi: {
    rehydrate: (...args: unknown[]) => rehydrateMock(...args),
  },
}));

vi.mock('@/lib/affiliateApi', () => ({
  generateBatchAffiliateUrls: (...args: unknown[]) => generateBatchAffiliateUrlsMock(...args),
}));

vi.mock('@/components/ShareButton', () => ({
  ShareButton: () => <button type="button">Share</button>,
}));

vi.mock('@/hooks/use-toast', () => ({
  toast: vi.fn(),
}));

function renderCard(product: Product) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  queryClient.setQueryData(['product', product.asin], product);

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <TooltipProvider>
          <ProductCard product={product} variant="compare" />
        </TooltipProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function product(): Product {
  return {
    asin: 'B0TEST1234',
    canonicalTitle: 'Test Product',
    canonicalImage: 'https://example.com/product.jpg',
    category: 'Household',
    prices: [
      {
        marketplace: 'DE',
        basePrice: 14.87,
        shippingPrice: 7.23,
        totalPrice: 22.1,
        currency: '€',
        availabilityStatus: 'available',
        deliveryEstimate: '7 days',
        affiliateUrl: null,
        lastChecked: new Date(),
        needsHydration: false,
        shippingPriceSource: 'confirmed',
      },
      {
        marketplace: 'ES',
        basePrice: 14.99,
        shippingPrice: null,
        totalPrice: null,
        currency: '€',
        availabilityStatus: 'available',
        deliveryEstimate: '7 days',
        affiliateUrl: null,
        lastChecked: new Date(),
        needsHydration: false,
      },
    ],
  } as unknown as Product;
}

describe('ProductCard compare actions', () => {
  beforeEach(() => {
    rehydrateMock.mockResolvedValue({});
    generateBatchAffiliateUrlsMock.mockResolvedValue({
      DE: { redirectUrl: 'https://prezzreali.mt/api/affiliate/redirect?asin=B0TEST1234&marketplace=DE', hasAffiliate: true, clickId: 'de-click' },
      ES: { redirectUrl: 'https://prezzreali.mt/api/affiliate/redirect?asin=B0TEST1234&marketplace=ES', hasAffiliate: true, clickId: 'es-click' },
    });
  });

  it('uses one product-level recheck button and removes repeated commission/recheck copy', async () => {
    renderCard(product());

    expect(screen.getByRole('button', { name: /recheck prices/i })).toBeInTheDocument();
    expect(screen.queryByText(/we may earn a commission/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/price different/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /recheck prices/i }));

    await waitFor(() => expect(rehydrateMock).toHaveBeenCalledTimes(4));
    expect(rehydrateMock).toHaveBeenCalledWith('B0TEST1234', expect.objectContaining({ marketplace: 'DE', mode: 'auto' }));
    expect(rehydrateMock).toHaveBeenCalledWith('B0TEST1234', expect.objectContaining({ marketplace: 'DE', mode: 'offers' }));
    expect(rehydrateMock).toHaveBeenCalledWith('B0TEST1234', expect.objectContaining({ marketplace: 'ES', mode: 'auto' }));
    expect(rehydrateMock).toHaveBeenCalledWith('B0TEST1234', expect.objectContaining({ marketplace: 'ES', mode: 'offers' }));
  });

  it('suppresses low-confidence price display and labels the Amazon action as verification', async () => {
    const lowConfidence = product();
    lowConfidence.prices = [
      {
        ...lowConfidence.prices[0],
        confidenceBand: 'low',
      },
    ];

    renderCard(lowConfidence);

    expect(screen.getAllByText(/Price not confidently verified/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/€22\.10/)).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('link', { name: /verify on amazon/i })).toBeInTheDocument());
  });

  it('marks medium-confidence confirmed rows as estimated', () => {
    const mediumConfidence = product();
    mediumConfidence.prices = [
      {
        ...mediumConfidence.prices[0],
        confidenceBand: 'medium',
      },
    ];

    renderCard(mediumConfidence);

    expect(screen.getByText(/Estimated/i)).toBeInTheDocument();
  });
});
