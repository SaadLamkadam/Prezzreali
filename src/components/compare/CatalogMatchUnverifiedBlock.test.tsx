/**
 * Truthful recovery UX for catalog matches that the default Malta-only
 * delivery filter strips. Locks two contracts:
 *
 *   1. The block surfaces the catalog match without claiming confirmed
 *      delivery, free shipping, or a delivered total. The seed catalog and
 *      any fresh, unhydrated real product hit this path.
 *   2. Pressing the action calls back with intent to flip the delivery
 *      filter to `all` — Compare wires this to setFilters.
 *
 * The forbidden phrases come from the homepage truth contract: those words
 * are reserved for verified Malta delivery and must not appear here.
 */

import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { CatalogMatchUnverifiedBlock } from './CompareEmptyStates';

vi.mock('@/lib/i18n/LocaleContext', () => ({
  useLocale: () => ({
    locale: 'en',
    t: (key: string) => {
      if (key === 'compare.catalogMatchUnverifiedTitle') return 'Catalog match found';
      if (key === 'compare.catalogMatchUnverifiedDesc')
        return 'This product is in our catalog, but Malta delivery has not been verified yet.';
      if (key === 'compare.catalogMatchUnverifiedAction') return 'Show catalog matches';
      if (key === 'compare.catalogMatchUnverifiedNote')
        return 'No delivered total is shown until delivery is verified.';
      if (key === 'compare.catalogMatchUnverifiedStaleNote')
        return 'These catalog rows are from cached data and may be outdated.';
      return key;
    },
  }),
}));

describe('CatalogMatchUnverifiedBlock', () => {
  it('renders truthful catalog-match copy and the recovery action', () => {
    render(<CatalogMatchUnverifiedBlock hiddenCount={1} onShowCatalog={() => {}} />);

    expect(screen.getByText('Catalog match found')).toBeInTheDocument();
    expect(
      screen.getByText(/Malta delivery has not been verified yet/i),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/No delivered total is shown until delivery is verified/i),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId('catalog-match-unverified-action'),
    ).toHaveTextContent('Show catalog matches');
  });

  it('shows the hidden count next to the action so users know what they will see', () => {
    render(<CatalogMatchUnverifiedBlock hiddenCount={3} onShowCatalog={() => {}} />);
    expect(
      screen.getByTestId('catalog-match-unverified-action'),
    ).toHaveTextContent('(3)');
  });

  it('omits the count badge when the hidden count is 0', () => {
    render(<CatalogMatchUnverifiedBlock hiddenCount={0} onShowCatalog={() => {}} />);
    expect(
      screen.getByTestId('catalog-match-unverified-action').textContent,
    ).not.toMatch(/\(\d+\)/);
  });

  it('invokes onShowCatalog when the action is pressed', () => {
    const onShowCatalog = vi.fn();
    render(<CatalogMatchUnverifiedBlock hiddenCount={1} onShowCatalog={onShowCatalog} />);
    fireEvent.click(screen.getByTestId('catalog-match-unverified-action'));
    expect(onShowCatalog).toHaveBeenCalledTimes(1);
  });

  it('never uses confirmed-delivery or free-shipping wording', () => {
    const { container } = render(
      <CatalogMatchUnverifiedBlock hiddenCount={1} onShowCatalog={() => {}} />,
    );
    const text = container.textContent || '';
    // These phrases belong to the homepage confirmed-deals surface and
    // would lie about an unhydrated catalog row.
    expect(text).not.toMatch(/confirmed (delivery|deal|total)/i);
    expect(text).not.toMatch(/free shipping/i);
    expect(text).not.toMatch(/cheapest/i);
    expect(text).toMatch(/has not been verified/i);
  });

  it('omits the stale note by default (fresh data)', () => {
    render(<CatalogMatchUnverifiedBlock hiddenCount={1} onShowCatalog={() => {}} />);
    expect(
      screen.queryByTestId('catalog-match-unverified-stale-note'),
    ).not.toBeInTheDocument();
  });

  it('surfaces a "may be outdated" note when stale=true', () => {
    render(
      <CatalogMatchUnverifiedBlock hiddenCount={1} onShowCatalog={() => {}} stale />,
    );
    const note = screen.getByTestId('catalog-match-unverified-stale-note');
    expect(note).toBeInTheDocument();
    expect(note).toHaveTextContent(/may be outdated/i);
  });
});
