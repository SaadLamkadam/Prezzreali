import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { HydrationProgressBar } from './HydrationProgressBar';

describe('HydrationProgressBar', () => {
  it('shows backend-reported progress while marketplace prices are pending', () => {
    const { container } = render(
      <HydrationProgressBar
        hydratedCount={6}
        totalSlots={12}
        pendingCount={6}
        connected={true}
      />,
    );

    expect(
      screen.getByRole('status', { name: /6 of 12 loaded/i }),
    ).toBeInTheDocument();
    expect(screen.getByText('6/12 loaded')).toBeInTheDocument();
    expect(container.querySelector('[style*="scaleX(0.5)"]')).toBeInTheDocument();
  });

  it('stops rendering when every marketplace slot is loaded', () => {
    const { container } = render(
      <HydrationProgressBar
        hydratedCount={12}
        totalSlots={12}
        pendingCount={0}
        connected={false}
      />,
    );

    expect(container.firstChild).toBeNull();
  });

  it('clamps inconsistent backend counts instead of overflowing the bar', () => {
    const { container } = render(
      <HydrationProgressBar
        hydratedCount={14}
        totalSlots={12}
        pendingCount={1}
        connected={true}
      />,
    );

    expect(screen.getByText('12/12 loaded')).toBeInTheDocument();
    expect(container.querySelector('[style*="scaleX(1)"]')).toBeInTheDocument();
  });
});
