/**
 * CatalogMatchCard truth contract.
 *
 * The card is the visual treatment for a catalog row with no verified
 * Malta delivery — the seed catalog and any unhydrated real product flow
 * through it. The contract is that it must NOT borrow the visual cues a
 * confirmed-result ProductCard uses (price-first anchor, marketplace
 * grid, buy CTA). It must say only what it can prove: the product
 * exists in the catalog.
 */

import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { CatalogMatchCard } from './CatalogMatchCard';
import type { Product } from '@/types/product';

vi.mock('@/lib/i18n/LocaleContext', () => ({
  useLocale: () => ({
    locale: 'en',
    t: (key: string, vars?: Record<string, string>) => {
      switch (key) {
        case 'compare.catalogMatchCardBadge':
          return 'Catalog match';
        case 'compare.catalogMatchCardStatus':
          return 'Delivery not verified';
        case 'compare.catalogMatchCardHelper':
          return 'This product is in the catalog. Malta delivery has not been confirmed yet.';
        case 'compare.catalogMatchCardCta':
          return 'View product details';
        case 'compare.catalogMatchCardAria':
          return `Catalog match: ${vars?.title || ''}, delivery not verified`;
        case 'compare.catalogMatchCardStaleNote':
          return 'Cached catalog data — may be outdated.';
        case 'compare.catalogMatchCardFrom':
          return 'From';
        case 'compare.catalogMatchCardOn':
          return `on Amazon ${vars?.marketplace || ''}`;
        case 'compare.catalogMatchCardShippingNote':
          return 'Delivery to Malta not confirmed — shipping shown at checkout on Amazon';
        case 'compare.catalogMatchCardUpdating':
          return 'Price updating — check the latest on Amazon.';
        case 'compare.catalogMatchCardCheckAmazon':
          return 'Check price on Amazon';
        case 'compare.savingsBadge':
          return `${vars?.amount || ''} cheaper than Amazon ${vars?.marketplace || ''}`;
        default:
          return key;
      }
    },
  }),
}));

const seedProduct: Product = {
  asin: 'B0DEVIPH15',
  canonicalTitle: 'Dev Seed — iPhone 15 Pro 256GB',
  canonicalImage: 'https://example.test/img.png',
  category: 'Electronics',
  condition: 'new',
  prices: [
    {
      marketplace: 'DE',
      basePrice: 1099,
      shippingPrice: null,
      totalPrice: null,
      currency: '€',
      availabilityStatus: 'available',
      deliveryEstimate: null,
      affiliateUrl: 'https://example.test/dp',
      lastChecked: new Date('2026-05-09T00:00:00Z').toISOString(),
      needsHydration: false,
      shippingPriceSource: 'checkout-only',
    },
  ],
} as unknown as Product;

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="probe-pathname">{location.pathname}</div>;
}

function renderInRouter(ui: React.ReactNode) {
  return render(
    <MemoryRouter initialEntries={['/compare?q=iphone']}>
      <Routes>
        <Route path="/compare" element={<>{ui}<LocationProbe /></>} />
        <Route path="/product/:slug" element={<LocationProbe />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('CatalogMatchCard', () => {
  it('renders the badge, a "From €…" base price, and a delivery caveat (V1 model)', () => {
    const { container } = renderInRouter(<CatalogMatchCard product={seedProduct} />);
    const text = container.textContent || '';
    expect(screen.getByTestId('catalog-match-badge')).toHaveTextContent('Catalog match');
    expect(text).toMatch(/From/);
    expect(text).toMatch(/1[.,]099/);
    expect(screen.getByTestId('catalog-match-shipping-note')).toHaveTextContent(/not confirmed/i);
  });

  it('uses "View product details" as the CTA, not a buy/cheapest action', () => {
    renderInRouter(<CatalogMatchCard product={seedProduct} />);
    expect(screen.getByTestId('catalog-match-cta')).toHaveTextContent('View product details');
  });

  it('shows the BASE price as "From €…", never a delivered total', () => {
    const { container } = renderInRouter(<CatalogMatchCard product={seedProduct} />);
    const text = container.textContent || '';
    expect(text).toMatch(/From/);
    expect(text).toMatch(/1[.,]099/);
    expect(text).not.toMatch(/delivered total/i);
    expect(text).not.toMatch(/\btotal\b/i);
  });

  it('never uses confirmed/cheapest/free-shipping/best-deal copy', () => {
    const { container } = renderInRouter(<CatalogMatchCard product={seedProduct} />);
    const text = container.textContent || '';
    expect(text).not.toMatch(/cheapest/i);
    expect(text).not.toMatch(/best deal/i);
    expect(text).not.toMatch(/free shipping/i);
    expect(text).not.toMatch(/delivered total/i);
    // "confirmed" is forbidden as a positive claim. The helper sentence
    // uses it in a negation ("has not been confirmed yet") which is the
    // truthful framing we want to keep.
    expect(text).not.toMatch(/\bconfirmed (delivery|deal|total|price|Malta)/i);
    expect(text).toMatch(/not confirmed/i);
  });

  it('navigates to the product detail page when the CTA is pressed', () => {
    renderInRouter(<CatalogMatchCard product={seedProduct} />);
    fireEvent.click(screen.getByTestId('catalog-match-cta'));
    const pathname = screen.getByTestId('probe-pathname').textContent || '';
    expect(pathname).toMatch(/^\/product\//);
    expect(pathname.toLowerCase()).toContain('b0deviph15');
  });

  it('omits the stale note by default (fresh catalog payload)', () => {
    renderInRouter(<CatalogMatchCard product={seedProduct} />);
    expect(screen.queryByTestId('catalog-match-stale-note')).not.toBeInTheDocument();
  });

  it('surfaces a "may be outdated" note when stale=true', () => {
    renderInRouter(<CatalogMatchCard product={seedProduct} stale />);
    const note = screen.getByTestId('catalog-match-stale-note');
    expect(note).toBeInTheDocument();
    expect(note).toHaveTextContent(/may be outdated/i);
  });

  it('shows the cross-marketplace savings badge when the spread is material', () => {
    const spreadProduct = {
      ...seedProduct,
      prices: [
        { ...seedProduct.prices[0], marketplace: 'IT', basePrice: 1052 },
        { ...seedProduct.prices[0], marketplace: 'DE', basePrice: 1099 },
      ],
    } as unknown as Product;
    renderInRouter(<CatalogMatchCard product={spreadProduct} />);
    const badge = screen.getByTestId('catalog-match-savings');
    expect(badge).toHaveTextContent(/€47 cheaper than Amazon/i); // 1099 - 1052
  });

  it('does NOT show the savings badge for a trivial spread (<€5)', () => {
    const tinySpread = {
      ...seedProduct,
      prices: [
        { ...seedProduct.prices[0], marketplace: 'IT', basePrice: 1097 },
        { ...seedProduct.prices[0], marketplace: 'DE', basePrice: 1099 },
      ],
    } as unknown as Product;
    renderInRouter(<CatalogMatchCard product={tinySpread} />);
    expect(screen.queryByTestId('catalog-match-savings')).not.toBeInTheDocument();
  });

  it('a price-less product links to Amazon (actionable, not a dead "pending")', () => {
    const unpriced = {
      ...seedProduct,
      prices: [{ ...seedProduct.prices[0], basePrice: null, needsHydration: true, affiliateUrl: 'https://www.amazon.de/dp/B0DEVIPH15?tag=mt010203-21' }],
    } as unknown as Product;
    renderInRouter(<CatalogMatchCard product={unpriced} />);
    const cta = screen.getByTestId('catalog-match-cta');
    expect(cta).toHaveTextContent('Check price on Amazon');
    expect(cta).toHaveAttribute('href', expect.stringContaining('amazon.de/dp/B0DEVIPH15'));
    expect(cta).toHaveAttribute('rel', expect.stringContaining('sponsored'));
  });

  it('exposes a truthful aria-label that names the unverified state', () => {
    renderInRouter(<CatalogMatchCard product={seedProduct} />);
    const card = screen.getByTestId('catalog-match-card');
    const aria = card.getAttribute('aria-label') || '';
    expect(aria).toMatch(/Catalog match/);
    expect(aria).toMatch(/delivery not verified/i);
  });
});
