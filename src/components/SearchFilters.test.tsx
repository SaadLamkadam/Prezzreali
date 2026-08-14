import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { SearchFiltersBar } from './SearchFilters';
import { DEFAULT_FILTERS } from '@/types/filters';

describe('SearchFiltersBar', () => {
  it('lets users toggle marketplace filters by clicking the visible text label', async () => {
    const onChange = vi.fn();
    render(<SearchFiltersBar filters={DEFAULT_FILTERS} onChange={onChange} />);

    fireEvent.click(screen.getByText('Amazon.de'));

    const applyButton = screen.getByRole('button', { name: 'Apply filters' });
    await waitFor(() => expect(applyButton).toBeEnabled());
    fireEvent.click(applyButton);

    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ marketplaces: ['DE'] }),
    );
  });

  it('lets users toggle offer quality filters by clicking their text labels', async () => {
    const onChange = vi.fn();
    render(<SearchFiltersBar filters={DEFAULT_FILTERS} onChange={onChange} />);

    fireEvent.click(screen.getByText('In stock only'));

    const applyButton = screen.getByRole('button', { name: 'Apply filters' });
    await waitFor(() => expect(applyButton).toBeEnabled());
    fireEvent.click(applyButton);

    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ inStockOnly: false }),
    );
  });
});
