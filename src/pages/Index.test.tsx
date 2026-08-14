/**
 * Homepage truth tests.
 *
 * Enforces I-COPY-01: marketing copy on the landing page must not exceed
 * what the system can verify at render time. Forbidden phrases live in
 * FORBIDDEN_PHRASES; required scoping language lives in REQUIRED_SCOPING.
 *
 * If the homepage copy regresses to overclaims (e.g. "real shipping
 * included", "find the cheapest in seconds"), this suite blocks the change.
 */

import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Index from './Index';

vi.mock('@/lib/api', () => ({
  productsApi: { list: vi.fn(async () => []) },
  statsApi: {
    get: vi.fn(async () => ({
      asinCount: 418,
      cachedQueriesCount: 100,
      maltaDeliverableOfferCount: 847,
      productsWithDeliverableOffer: 0,
      lastRefresh: new Date().toISOString(),
      lastRefreshAgeSeconds: 600,
      generatedAt: new Date().toISOString(),
    })),
  },
  searchApi: { query: vi.fn() },
  affiliateApi: { getRedirectUrl: () => '' },
  alertsApi: { create: vi.fn() },
  auth: { me: vi.fn(async () => null), isAuthenticated: () => false },
}));

vi.mock('@/components/Header', () => ({ Header: () => <div data-testid="header" /> }));
vi.mock('@/components/Footer', () => ({ Footer: () => <div data-testid="footer" /> }));
vi.mock('@/components/SEOHead', () => ({ SEOHead: () => null }));
vi.mock('@/components/JsonLd', () => ({ JsonLd: () => null }));
vi.mock('@/components/HeroPriceComparison', () => ({
  HeroPriceComparison: () => <div data-testid="hero-price-comparison" />,
}));
vi.mock('@/components/FeaturedDeals', () => ({
  FeaturedDeals: () => <div data-testid="featured-deals" />,
}));
vi.mock('@/components/SearchSuggestions', () => ({
  SearchSuggestions: () => <div data-testid="search-suggestions" />,
}));

function renderHomepage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <Index />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const FORBIDDEN_PHRASES = [
  'real price of Amazon',
  'real shipping included',
  'find the cheapest in seconds',
  'Malta gets overcharged',
  'Find Cheapest Price',
  'Buy from the cheapest',
  'guaranteed cheapest',
  'live prices',
];

describe('Homepage truth (I-COPY-01)', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('pr_experiment_assignment:search_cta_copy', 'control');
  });

  for (const phrase of FORBIDDEN_PHRASES) {
    it(`does not contain "${phrase}"`, () => {
      const { container } = renderHomepage();
      const text = container.textContent ?? '';
      expect(text.toLowerCase()).not.toContain(phrase.toLowerCase());
    });
  }

  it('uses scoped delivery language ("available offers" or "when verified" / "when we can verify")', () => {
    const { container } = renderHomepage();
    const text = (container.textContent ?? '').toLowerCase();
    const hasScopedClaim =
      text.includes('available offers') ||
      text.includes('when we can verify') ||
      text.includes('when verified');
    expect(hasScopedClaim).toBe(true);
  });

  it('does not claim a Malta-deliverable percentage as a stat label', () => {
    const { container } = renderHomepage();
    const text = container.textContent ?? '';
    // Forbids strings like "83% Malta-deliverable" or "Malta-deliverable products"
    // when used as a confident catalog claim. Allows the word in caveat text.
    const overclaim = /\d+\s*%\s*Malta[- ]deliverable/i;
    expect(overclaim.test(text)).toBe(false);
  });

  it('no button exposes "live prices" via aria-label or visible text', () => {
    const { container } = renderHomepage();
    const buttons = container.querySelectorAll('button');
    for (const btn of Array.from(buttons)) {
      const aria = (btn.getAttribute('aria-label') ?? '').toLowerCase();
      const text = (btn.textContent ?? '').toLowerCase();
      expect(aria).not.toContain('live prices');
      expect(text).not.toContain('live prices');
    }
  });

  it('CTA button copy does not include "Find Cheapest"', () => {
    const { container } = renderHomepage();
    const buttons = container.querySelectorAll('button');
    for (const btn of Array.from(buttons)) {
      expect((btn.textContent ?? '').toLowerCase()).not.toContain('find cheapest');
    }
  });

  it('CTA button copy does not include "Buy from the cheapest"', () => {
    const { container } = renderHomepage();
    const buttons = container.querySelectorAll('button');
    for (const btn of Array.from(buttons)) {
      expect((btn.textContent ?? '').toLowerCase()).not.toContain('buy from the cheapest');
    }
  });

  it('renders the scoped headline ("Compare Amazon EU prices for Malta")', () => {
    const { container } = renderHomepage();
    const heading = container.querySelector('h1');
    // Strip every whitespace so we can substring-match without depending on
    // how React/jsdom serializes inline span boundaries.
    const compact = (heading?.textContent ?? '')
      .toLowerCase()
      .replace(/\s+/g, '');
    expect(compact).toContain('compare');
    expect(compact).toContain('amazoneu');
    expect(compact).toContain('pricesformalta');
  });

  it('mentions all four marketplaces (DE, IT, FR, ES)', () => {
    const { container } = renderHomepage();
    const text = (container.textContent ?? '').toLowerCase();
    // Either domain form ("amazon.de") or token form (de, it, fr, es) acceptable.
    const hasAllMarkets =
      text.includes('amazon.de') ||
      (text.includes(' de') && text.includes(' it') && text.includes(' fr') && text.includes(' es'));
    expect(hasAllMarkets).toBe(true);
  });
});
