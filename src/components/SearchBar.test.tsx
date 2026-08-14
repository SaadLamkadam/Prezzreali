import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render as rtlRender, screen, fireEvent, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import { SearchBar } from './SearchBar';

function render(ui: ReactElement) {
  return rtlRender(<MemoryRouter>{ui}</MemoryRouter>);
}
import * as api from '@/lib/api';
import * as analytics from '@/lib/analyticsTracker';

// Mock API modules
vi.mock('@/lib/api', () => ({
  searchApi: { query: vi.fn() },
  productsApi: { list: vi.fn() },
}));

vi.mock('@/lib/analyticsTracker', () => ({
  trackExperimentExposure: vi.fn(),
  trackExperimentConversion: vi.fn(),
}));

const navigateMock = vi.fn();
vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return {
    ...actual,
    useNavigate: () => navigateMock,
  };
});

describe('SearchBar', () => {
  const mockOnSearch = vi.fn();
  const mockProduct = {
    id: 'B123456789',
    asin: 'B123456789',
    canonicalTitle: 'Test Product',
    canonicalImage: 'https://example.com/image.jpg',
    category: 'Electronics' as const,
    prices: [],
  };

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    localStorage.setItem('pr_experiment_assignment:search_cta_copy', 'control');
    mockOnSearch.mockClear();
    navigateMock.mockClear();
  });

  it('renders search input', () => {
    render(<SearchBar onSearch={mockOnSearch} />);
    const input = screen.getByPlaceholderText(/AirPods/i);
    expect(input).toBeInTheDocument();
  });

  it('tracks the assigned CTA experiment exposure', () => {
    render(<SearchBar onSearch={mockOnSearch} />);

    expect(analytics.trackExperimentExposure).toHaveBeenCalledWith(
      'search_cta_copy',
      'control',
      'search_bar_cta'
    );
  });

  it('renders the variant CTA copy when assigned', () => {
    localStorage.setItem('pr_experiment_assignment:search_cta_copy', 'variant');

    render(<SearchBar onSearch={mockOnSearch} />);

    expect(screen.getByRole('button', { name: /compare prices/i })).toBeInTheDocument();
  });

  it('tracks experiment conversion when the user submits a valid search', async () => {
    render(<SearchBar onSearch={mockOnSearch} />);
    const input = screen.getByPlaceholderText(/AirPods/i);

    await userEvent.type(input, 'iphone 15');
    await userEvent.click(screen.getByRole('button', { name: /compare prices/i }));

    expect(analytics.trackExperimentConversion).toHaveBeenCalledWith(
      'search_cta_copy',
      'control',
      'search_submitted',
      expect.objectContaining({ queryLength: 9, isAmazonInput: false })
    );
    expect(mockOnSearch).toHaveBeenCalledWith('iphone 15', undefined, false);
  });

  it('passes a valid ASIN through for product-route handling', async () => {
    render(<SearchBar onSearch={mockOnSearch} />);
    const input = screen.getByPlaceholderText(/AirPods/i);

    await userEvent.type(input, 'B0CHWV5HTM');
    await userEvent.click(screen.getByRole('button', { name: /compare prices/i }));

    expect(mockOnSearch).toHaveBeenCalledWith('B0CHWV5HTM', 'B0CHWV5HTM', false);
  });

  it('fetches suggestions from catalog API', async () => {
    const productsApiMock = vi.spyOn(api.productsApi, 'list');
    productsApiMock.mockResolvedValue([mockProduct]);

    render(<SearchBar onSearch={mockOnSearch} />);
    const input = screen.getByPlaceholderText(/AirPods/i);

    await userEvent.type(input, 'test');
    await waitFor(() => {
      expect(productsApiMock).toHaveBeenCalledWith({ q: 'test', limit: 5 });
    });
  });

  it('does not trigger live scraping for suggestions', async () => {
    const searchApiMock = vi.spyOn(api.searchApi, 'query');
    const productsApiMock = vi.spyOn(api.productsApi, 'list');
    productsApiMock.mockResolvedValue([mockProduct]);

    render(<SearchBar onSearch={mockOnSearch} />);
    const input = screen.getByPlaceholderText(/AirPods/i);

    await userEvent.type(input, 'test');
    await waitFor(() => {
      expect(productsApiMock).toHaveBeenCalledWith({ q: 'test', limit: 5 });
    });
    expect(searchApiMock).not.toHaveBeenCalled();
  });

  it('shows suggestions dropdown with products', async () => {
    const productsApiMock = vi.spyOn(api.productsApi, 'list');
    productsApiMock.mockResolvedValue([mockProduct]);

    render(<SearchBar onSearch={mockOnSearch} />);
    const input = screen.getByPlaceholderText(/AirPods/i);

    await userEvent.type(input, 'test');
    await waitFor(() => {
      expect(screen.getByText('Test Product')).toBeInTheDocument();
    });
  });

  it('clears suggestions for queries shorter than 2 characters', async () => {
    render(<SearchBar onSearch={mockOnSearch} />);
    const input = screen.getByPlaceholderText(/AirPods/i);

    await userEvent.type(input, 'a');
    expect(screen.queryByRole('button', { name: /test product/i })).not.toBeInTheDocument();
  });

  it('calls onSearch when suggestion is clicked', async () => {
    const productsApiMock = vi.spyOn(api.productsApi, 'list');
    productsApiMock.mockResolvedValue([mockProduct]);

    render(<SearchBar onSearch={mockOnSearch} />);
    const input = screen.getByPlaceholderText(/AirPods/i);

    await userEvent.type(input, 'test');
    await waitFor(() => {
      expect(screen.getByText('Test Product')).toBeInTheDocument();
    });

    const suggestionButton = screen.getByText('Test Product').closest('button');
    fireEvent.click(suggestionButton!);

    expect(navigateMock).toHaveBeenCalledWith(
      `/compare?q=${encodeURIComponent(mockProduct.canonicalTitle)}`
    );
  });

  it('selects suggestions on mouse down before the dropdown can be dismissed', async () => {
    const productsApiMock = vi.spyOn(api.productsApi, 'list');
    productsApiMock.mockResolvedValue([mockProduct]);

    render(<SearchBar onSearch={mockOnSearch} />);
    const input = screen.getByPlaceholderText(/AirPods/i);

    await userEvent.type(input, 'test');
    await waitFor(() => {
      expect(screen.getByText('Test Product')).toBeInTheDocument();
    });

    const suggestionButton = screen.getByText('Test Product').closest('button');
    fireEvent.mouseDown(suggestionButton!);

    expect(navigateMock).toHaveBeenCalledWith(
      `/compare?q=${encodeURIComponent(mockProduct.canonicalTitle)}`
    );
  });

  it('closes suggestions when clicking outside', async () => {
    const productsApiMock = vi.spyOn(api.productsApi, 'list');
    productsApiMock.mockResolvedValue([mockProduct]);

    const { container } = render(
      <div>
        <SearchBar onSearch={mockOnSearch} />
        <div data-testid="outside">Outside element</div>
      </div>
    );

    const input = screen.getByPlaceholderText(/AirPods/i);
    await userEvent.type(input, 'test');

    await waitFor(() => {
      expect(screen.getByText('Test Product')).toBeInTheDocument();
    });

    const outside = screen.getByTestId('outside');
    fireEvent.mouseDown(outside);

    await waitFor(() => {
      expect(screen.queryByText('Test Product')).not.toBeInTheDocument();
    });
  });

  describe('isSubmitting prop', () => {
    it('disables the submit button when isSubmitting is true', () => {
      render(<SearchBar onSearch={mockOnSearch} isSubmitting={true} />);
      const button = screen.getByRole('button', { name: /checking/i });
      expect(button).toBeDisabled();
    });

    it('shows the loading label when isSubmitting is true', () => {
      render(<SearchBar onSearch={mockOnSearch} isSubmitting={true} />);
      expect(screen.getByText(/checking/i)).toBeInTheDocument();
    });

    it('does not call onSearch when button is clicked while isSubmitting is true', async () => {
      render(<SearchBar onSearch={mockOnSearch} isSubmitting={true} />);
      const button = screen.getByRole('button', { name: /checking/i });
      await userEvent.click(button);
      expect(mockOnSearch).not.toHaveBeenCalled();
    });

    it('does not call onSearch when Enter is pressed while isSubmitting is true', async () => {
      render(<SearchBar onSearch={mockOnSearch} isSubmitting={true} initialQuery="iphone 15" />);
      const input = screen.getByPlaceholderText(/AirPods/i);
      await userEvent.click(input);
      await userEvent.keyboard('{Enter}');
      expect(mockOnSearch).not.toHaveBeenCalled();
    });

    it('shows the normal button label when isSubmitting is false', () => {
      render(<SearchBar onSearch={mockOnSearch} isSubmitting={false} />);
      expect(screen.getByRole('button', { name: /compare prices/i })).not.toBeDisabled();
    });
  });

  it('handles catalog API failure gracefully', async () => {
    const searchApiMock = vi.spyOn(api.searchApi, 'query');
    const productsApiMock = vi.spyOn(api.productsApi, 'list');

    productsApiMock.mockRejectedValue(new Error('Catalog search failed'));

    render(<SearchBar onSearch={mockOnSearch} />);
    const input = screen.getByPlaceholderText(/AirPods/i);

    await userEvent.type(input, 'test');

    // Should not throw and should handle gracefully
    await waitFor(() => {
      expect(productsApiMock).toHaveBeenCalled();
    });
    expect(searchApiMock).not.toHaveBeenCalled();
  });
});
