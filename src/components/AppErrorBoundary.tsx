import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, Home, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { logger } from '@/lib/logger';
import { Sentry } from '@/lib/sentry';

interface AppErrorBoundaryProps {
  children: ReactNode;
}

interface AppErrorBoundaryState {
  error: Error | null;
}

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    logger.error('Unhandled page error:', { error, componentStack: errorInfo.componentStack });
    Sentry.captureException(error, {
      contexts: { react: { componentStack: errorInfo.componentStack } },
    });
  }

  private reloadPage = () => {
    window.location.reload();
  };

  private goHome = () => {
    window.location.assign('/');
  };

  private retrySearch = () => {
    // If we're on a search route with a query, just reload the page.
    // If not, redirect to home.
    if (window.location.search.includes('q=')) {
      window.location.reload();
    } else {
      this.goHome();
    }
  };

  render() {
    if (!this.state.error) return this.props.children;

    const isSearchRoute = window.location.pathname.includes('/compare') && window.location.search.includes('q=');

    return (
      <main id="main-content" tabIndex={-1} className="min-h-screen bg-background px-4 py-16">
        <div className="mx-auto flex max-w-xl flex-col items-start gap-5 rounded-lg border border-border bg-card p-6 shadow-sm">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-full bg-destructive/10 text-destructive">
              <AlertTriangle className="h-5 w-5" />
            </span>
            <div>
              <h1 className="text-xl font-semibold text-foreground">Something went wrong</h1>
              <p className="text-sm text-muted-foreground">This page hit an unexpected error.</p>
            </div>
          </div>

          <div className="flex flex-wrap gap-3">
            {isSearchRoute ? (
              <>
                <Button type="button" onClick={this.retrySearch} className="gap-2">
                  <RefreshCw className="h-4 w-4" />
                  Search again
                </Button>
                <Button type="button" variant="outline" onClick={this.goHome} className="gap-2">
                  <Home className="h-4 w-4" />
                  Back to home
                </Button>
              </>
            ) : (
              <>
                <Button type="button" onClick={this.reloadPage} className="gap-2">
                  <RefreshCw className="h-4 w-4" />
                  Reload page
                </Button>
                <Button type="button" variant="outline" onClick={this.goHome} className="gap-2">
                  <Home className="h-4 w-4" />
                  Go home
                </Button>
              </>
            )}
          </div>

          <form
            className="w-full flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const input = (e.currentTarget.elements.namedItem('q') as HTMLInputElement)?.value || '';
              window.location.assign(`/compare?q=${encodeURIComponent(input)}`);
            }}
          >
            <input
              name="q"
              type="search"
              placeholder="Search products..."
              defaultValue={new URLSearchParams(window.location.search).get('q') || ''}
              className="flex-1 rounded-md border border-border bg-background px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/40"
            />
            <Button type="submit" size="sm">Search</Button>
          </form>

          <div className="flex gap-4">
            <a href="/compare?q=smartphone" className="text-sm text-primary underline-offset-2 hover:underline">Smartphones</a>
            <a href="/compare?q=laptop" className="text-sm text-primary underline-offset-2 hover:underline">Laptops</a>
            <a href="/compare?q=headphones" className="text-sm text-primary underline-offset-2 hover:underline">Headphones</a>
          </div>
        </div>
      </main>
    );
  }
}
