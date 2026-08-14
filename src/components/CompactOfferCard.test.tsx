import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { Product } from '@/types/product';
import { CompactOfferCard } from './CompactOfferCard';

vi.mock('@/lib/i18n/LocaleContext', () => ({
  useLocale: () => ({
    t: (key: string, params?: Record<string, unknown>) => {
      const map: Record<string, string> = {
        'deals.savings': `Save €${params?.amount}`,
        'deals.marketplaceOne': '1 confirmed marketplace',
        'deals.marketplaceMany': `${params?.count} confirmed marketplaces`,
        'deals.compareN': `Compare ${params?.count} prices`,
        'card.unavailable': 'Not available in Malta',
        'condition.refurbished': 'Refurbished',
        'condition.openBox': 'Open box',
      };
      return map[key] ?? key;
    },
    locale: 'en',
  }),
}));

function wrap(ui: React.ReactElement) {
  return render(<MemoryRouter>{ui}</MemoryRouter>);
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}</div>;
}

function confirmedProduct(overrides?: Partial<Product>): Product {
  return {
    asin: 'B0COMPACT01',
    canonicalTitle: 'Sony WH-1000XM5 Headphones',
    canonicalImage: 'https://example.com/headphones.jpg',
    category: 'Electronics',
    prices: [
      {
        marketplace: 'DE',
        basePrice: 279.00,
        shippingPrice: 0,
        totalPrice: 279.00,
        currency: '€',
        availabilityStatus: 'available',
        deliveryEstimate: '3–5 days',
        affiliateUrl: null,
        lastChecked: new Date(),
        needsHydration: false,
        shippingPriceSource: 'confirmed',
      },
    ],
    ...overrides,
  } as unknown as Product;
}

describe('CompactOfferCard', () => {
  it('renders product title', () => {
    wrap(<CompactOfferCard product={confirmedProduct()} />);
    expect(screen.getAllByText('Sony WH-1000XM5 Headphones').length).toBeGreaterThan(0);
  });

  it('renders confirmed total price', () => {
    wrap(<CompactOfferCard product={confirmedProduct()} />);
    expect(screen.getByText(/279/)).toBeInTheDocument();
  });

  it('renders marketplace trust status', () => {
    wrap(<CompactOfferCard product={confirmedProduct()} />);
    expect(screen.getByText('1 confirmed marketplace')).toBeInTheDocument();
  });

  it('renders compare button', () => {
    wrap(<CompactOfferCard product={confirmedProduct()} />);
    expect(screen.getByRole('button', { name: /compare/i })).toBeInTheDocument();
  });

  it('navigates compare CTA to the product decision route', async () => {
    render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={<CompactOfferCard product={confirmedProduct()} />} />
          <Route path="/product/:slug" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>,
    );

    await userEvent.click(screen.getByRole('button', { name: /compare/i }));

    expect(screen.getByTestId('location')).toHaveTextContent('/product/b0compact01');
  });

  it('image container has fixed compact height class', () => {
    wrap(<CompactOfferCard product={confirmedProduct()} />);
    const imageLink = document.querySelector('.compact-offer-image');
    expect(imageLink).not.toBeNull();
    expect(imageLink?.className).toContain('h-[104px]');
    const img = imageLink?.querySelector('img');
    expect(img?.className).toContain('max-h-[92px]');
    expect(img?.className).toContain('object-contain');
  });

  it('title is clamped to two lines for scan density', () => {
    wrap(<CompactOfferCard product={confirmedProduct()} />);
    const title = screen.getByRole('heading', { name: 'Sony WH-1000XM5 Headphones' });
    expect(title.className).toContain('line-clamp-2');
  });

  it('renders price, marketplace, trust, and action together', () => {
    wrap(<CompactOfferCard product={confirmedProduct()} />);
    expect(screen.getByText(/279/)).toBeInTheDocument();
    expect(screen.getByText('Amazon.de')).toBeInTheDocument();
    expect(screen.getByText('1 confirmed marketplace')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /compare 1 prices/i })).toBeInTheDocument();
  });

  it('shows alert signup when no confirmed prices exist', () => {
    const p = confirmedProduct({
      prices: [
        {
          marketplace: 'DE',
          basePrice: null,
          shippingPrice: null,
          totalPrice: null,
          currency: '€',
          availabilityStatus: 'hard_unavailable',
          deliveryEstimate: null,
          affiliateUrl: null,
          lastChecked: new Date(),
          needsHydration: false,
        } as any,
      ],
    });
    wrap(<CompactOfferCard product={p} />);
    expect(screen.getByText('Not yet verified for Malta delivery')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: /email/i })).toBeInTheDocument();
  });

  it('does not render savings badge when isBiggestSavings is false', () => {
    wrap(<CompactOfferCard product={confirmedProduct()} isBiggestSavings={false} />);
    expect(screen.queryByText(/save/i)).not.toBeInTheDocument();
  });

  it('renders condition badge for refurbished products', () => {
    const p = confirmedProduct({ condition: 'refurbished' } as any);
    wrap(<CompactOfferCard product={p} />);
    expect(screen.getByText('Refurbished')).toBeInTheDocument();
  });

  // INV-PRICE-003: band gates display only.
  describe('confidence band display', () => {
    function withBand(band: 'high' | 'medium' | 'low'): Product {
      const p = confirmedProduct();
      (p.prices[0] as any).confidenceBand = band;
      (p.prices[0] as any).confidenceScore = band === 'high' ? 95 : band === 'medium' ? 65 : 30;
      return p;
    }

    it('band=low: suppresses the price number and shows Verify on Amazon link', () => {
      wrap(<CompactOfferCard product={withBand('low')} />);
      expect(screen.getByTestId('confidence-low-DE')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /Verify on Amazon/i })).toBeInTheDocument();
      expect(screen.queryByText(/279/)).not.toBeInTheDocument();
    });

    it('band=medium: renders Estimated badge and keeps the price', () => {
      wrap(<CompactOfferCard product={withBand('medium')} />);
      expect(screen.getByTestId('confidence-medium-DE')).toBeInTheDocument();
      expect(screen.getByText('Estimated')).toBeInTheDocument();
      expect(screen.getByText(/279/)).toBeInTheDocument();
      expect(screen.queryByTestId('confidence-low-DE')).not.toBeInTheDocument();
    });

    it('band=high: keeps the existing confirmed display with the high testid', () => {
      wrap(<CompactOfferCard product={withBand('high')} />);
      expect(screen.getByTestId('confidence-high-DE')).toBeInTheDocument();
      expect(screen.getByText(/279/)).toBeInTheDocument();
      expect(screen.queryByTestId('confidence-low-DE')).not.toBeInTheDocument();
      expect(screen.queryByTestId('confidence-medium-DE')).not.toBeInTheDocument();
    });
  });

  it('renders "from €X + delivery not yet confirmed" when no confirmed total exists but base price is known', () => {
    // INV-SANITY-001 / trust-first: when shipping is unknown we never lie about
    // the total. We show the item price with explicit "delivery not yet
    // confirmed" so users always know exactly what we know.
    const p = confirmedProduct({
      prices: [
        {
          marketplace: 'DE',
          basePrice: 82.7,
          shippingPrice: null,
          totalPrice: null,
          currency: '€',
          availabilityStatus: 'available',
          deliveryEstimate: null,
          affiliateUrl: null,
          lastChecked: new Date(),
          needsHydration: true,
          shippingPriceSource: null,
        } as any,
      ],
    });
    wrap(<CompactOfferCard product={p} />);
    expect(screen.getByTestId('compact-offer-pending')).toBeInTheDocument();
    expect(screen.getByText(/from .*82\.70/i)).toBeInTheDocument();
    expect(screen.getByText(/shipping shown at checkout/i)).toBeInTheDocument();
    // Must NOT claim confirmed marketplace count
    expect(screen.queryByText(/confirmed marketplace/i)).not.toBeInTheDocument();
  });

  it('confirmed price takes precedence — pending block does not appear when confirmed exists', () => {
    wrap(<CompactOfferCard product={confirmedProduct()} />);
    expect(screen.queryByTestId('compact-offer-pending')).not.toBeInTheDocument();
    expect(screen.queryByText(/shipping shown at checkout/i)).not.toBeInTheDocument();
  });
});
