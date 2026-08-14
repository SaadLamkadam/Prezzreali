import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AppErrorBoundary } from './AppErrorBoundary';

function BrokenPage(): JSX.Element {
  throw new Error('boom');
}

describe('AppErrorBoundary', () => {
  it('renders a recovery page instead of a blank screen after a page crash', () => {
    render(
      <AppErrorBoundary>
        <BrokenPage />
      </AppErrorBoundary>
    );

    expect(screen.getByRole('heading', { name: /something went wrong/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /reload page/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /go home/i })).toBeInTheDocument();
  });
});
