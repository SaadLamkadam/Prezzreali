/**
 * ShareButton — covers the two real-user paths:
 *   1. Mobile: Web Share API picks up the canonical /compare?q=ASIN URL.
 *   2. Desktop: clipboard fallback writes the share text + URL.
 */

import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ShareButton } from './ShareButton';
import type { Product } from '@/types/product';

vi.mock('@/lib/i18n/LocaleContext', () => ({
  useLocale: () => ({
    locale: 'en',
    t: (key: string, vars?: Record<string, string>) => {
      if (!vars) return key;
      let out = key;
      for (const [k, v] of Object.entries(vars)) {
        out += `[${k}=${v}]`;
      }
      return out;
    },
  }),
}));

vi.mock('@/lib/analyticsTracker', () => ({
  trackShareInitiated: vi.fn(),
  trackShareCompleted: vi.fn(),
}));

vi.mock('@/hooks/use-toast', () => ({
  toast: vi.fn(),
}));

function mkProduct(): Product {
  return {
    asin: 'B0C9DLD81P',
    canonicalTitle: 'Echo Dot 5th Gen',
    canonicalImage: 'https://example.com/img.jpg',
    category: 'Electronics',
    prices: [
      {
        marketplace: 'DE',
        basePrice: 39.99,
        shippingPrice: 0,
        totalPrice: 39.99,
        currency: '€',
        availabilityStatus: 'available',
        deliveryEstimate: '3-5 days',
        affiliateUrl: 'https://amazon.de/dp/B0C9DLD81P',
        lastChecked: new Date(),
      },
    ],
  } as unknown as Product;
}

function renderButton(product = mkProduct()) {
  return render(
    <TooltipProvider>
      <ShareButton product={product} />
    </TooltipProvider>
  );
}

describe('ShareButton', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'location', {
      value: { origin: 'https://prezzreali.com' },
      writable: true,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders the share label', () => {
    renderButton();
    expect(screen.getByRole('button', { name: /share\.button/i })).toBeDefined();
  });

  it('uses navigator.share when available with canonical compare URL', async () => {
    const shareMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', { value: shareMock, configurable: true });
    Object.defineProperty(navigator, 'canShare', {
      value: () => true,
      configurable: true,
    });

    renderButton();
    fireEvent.click(screen.getByRole('button'));

    await waitFor(() => expect(shareMock).toHaveBeenCalledTimes(1));
    const arg = shareMock.mock.calls[0][0];
    expect(arg.url).toBe('https://prezzreali.com/compare?q=B0C9DLD81P');
    expect(arg.title).toBe('Echo Dot 5th Gen');
    expect(arg.text).toContain('share.priceLine');
  });

  it('falls back to clipboard when navigator.share is unavailable', async () => {
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    renderButton();
    fireEvent.click(screen.getByRole('button'));

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const text = writeText.mock.calls[0][0] as string;
    expect(text).toContain('Echo Dot 5th Gen');
    expect(text).toContain('https://prezzreali.com/compare?q=B0C9DLD81P');
  });

  it('does not surface AbortError when user cancels the native share sheet', async () => {
    const shareMock = vi
      .fn()
      .mockRejectedValue(new DOMException('cancelled', 'AbortError'));
    Object.defineProperty(navigator, 'share', { value: shareMock, configurable: true });
    Object.defineProperty(navigator, 'canShare', {
      value: () => true,
      configurable: true,
    });
    const writeText = vi.fn();
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    renderButton();
    fireEvent.click(screen.getByRole('button'));

    await waitFor(() => expect(shareMock).toHaveBeenCalled());
    // AbortError must NOT trigger the clipboard fallback — the user explicitly
    // cancelled, so silently dumping a copy into their clipboard would be rude.
    expect(writeText).not.toHaveBeenCalled();
  });
});
