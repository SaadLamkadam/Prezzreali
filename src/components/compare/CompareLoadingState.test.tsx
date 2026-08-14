import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { CompareLoadingState } from './CompareLoadingState';

describe('CompareLoadingState', () => {
  it('does not invent progress before the backend reports marketplace slots', () => {
    render(<CompareLoadingState query="iphone 15" />);

    expect(
      screen.getByRole('status', { name: /searching the catalog and amazon marketplaces/i }),
    ).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByText(/waiting for the first search response/i)).toBeInTheDocument();
    expect(screen.queryByText(/confirming delivery/i)).not.toBeInTheDocument();
  });

  it('renders measured marketplace progress from the backend', () => {
    render(
      <CompareLoadingState
        query="iphone 15"
        hydratedCount={5}
        totalSlots={12}
        pendingCount={7}
      />,
    );

    expect(
      screen.getByRole('status', { name: /5 of 12 complete/i }),
    ).toBeInTheDocument();
    expect(screen.getByText('5/12 loaded')).toBeInTheDocument();
  });
});
