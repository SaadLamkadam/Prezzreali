import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useHydrationStream } from './useHydrationStream';

// Mock EventSource
class MockEventSource {
  url: string;
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  listeners: Record<string, ((event: Event) => void)[]> = {};

  close = vi.fn();

  constructor(url: string) {
    this.url = url;
    MockEventSource.instances.push(this);
  }

  addEventListener(event: string, cb: (event: Event) => void) {
    if (!this.listeners[event]) this.listeners[event] = [];
    this.listeners[event].push(cb);
  }

  // Test helpers
  triggerOpen() {
    if (this.onopen) this.onopen(new Event('open'));
  }

  triggerMessage(data: Record<string, unknown>) {
    if (this.onmessage) this.onmessage({ data: JSON.stringify(data) } as MessageEvent);
  }

  triggerError() {
    if (this.onerror) this.onerror(new Event('error'));
  }

  triggerEvent(event: string) {
    if (this.listeners[event]) {
      this.listeners[event].forEach(cb => cb(new Event(event)));
    }
  }

  static instances: MockEventSource[] = [];
}

describe('useHydrationStream', () => {
  let originalEventSource: typeof EventSource;

  beforeEach(() => {
    originalEventSource = global.EventSource;
    global.EventSource = MockEventSource as unknown as typeof EventSource;
    MockEventSource.instances = [];
  });

  afterEach(() => {
    global.EventSource = originalEventSource;
    vi.restoreAllMocks();
  });

  it('connects and resolves data on message', () => {
    const { result } = renderHook(() => useHydrationStream({ query: 'iphone' }));

    expect(MockEventSource.instances).toHaveLength(1);
    const es = MockEventSource.instances[0];

    // connected starts false; onopen fires to confirm the live connection
    expect(result.current.connected).toBe(false);
    act(() => { es.triggerOpen(); });
    expect(result.current.connected).toBe(true);

    act(() => {
      es.triggerMessage({
        cached: true,
        pendingCount: 5,
        hydratedCount: 2,
        totalMarketplaceSlots: 10,
        lastUpdated: '2023-01-01'
      });
    });

    expect(result.current.pendingCount).toBe(5);
    expect(result.current.hydratedCount).toBe(2);
    expect(result.current.totalMarketplaceSlots).toBe(10);
    expect(result.current.connected).toBe(true);
  });

  it('triggers the error fallback on error event', () => {
    const { result } = renderHook(() => useHydrationStream('iphone'));
    const es = MockEventSource.instances[0];

    // connected starts false; establish the connection then trigger an error
    act(() => { es.triggerOpen(); });
    expect(result.current.connected).toBe(true);

    act(() => {
      es.triggerError();
    });

    expect(result.current.connected).toBe(false);
  });

  it('closes properly on complete event', () => {
    const { result } = renderHook(() => useHydrationStream('iphone'));
    const es = MockEventSource.instances[0];

    act(() => {
      es.triggerEvent('complete');
    });

    expect(result.current.connected).toBe(false);
    expect(result.current.pendingCount).toBe(0);
    expect(es.close).toHaveBeenCalled();
  });

  it('closes properly on timeout event', () => {
    const { result } = renderHook(() => useHydrationStream('iphone'));
    const es = MockEventSource.instances[0];

    act(() => {
      es.triggerEvent('timeout');
    });

    expect(result.current.connected).toBe(false);
    expect(es.close).toHaveBeenCalled();
  });

  it('closes properly on unmount', () => {
    const { unmount } = renderHook(() => useHydrationStream('iphone'));
    const es = MockEventSource.instances[0];

    unmount();
    expect(es.close).toHaveBeenCalled();
  });
  
  it('does not connect if enabled=false', () => {
    renderHook(() => useHydrationStream({ query: 'iphone', enabled: false }));
    expect(MockEventSource.instances).toHaveLength(0);
  });

  it('does not connect if query is too short', () => {
    renderHook(() => useHydrationStream({ query: 'i' }));
    expect(MockEventSource.instances).toHaveLength(0);
  });

  it('builds the correct URL with query params', () => {
    renderHook(() => useHydrationStream({ 
      query: 'iphone',
      cursor: 'cursor_123',
      limit: 10,
      marketplaces: ['uk', 'de'] as unknown as import('@/types/product').Marketplace[]
    }));
    
    expect(MockEventSource.instances).toHaveLength(1);
    const es = MockEventSource.instances[0];
    
    expect(es.url).toContain('q=iphone');
    expect(es.url).toContain('cursor=cursor_123');
    expect(es.url).toContain('limit=10');
    expect(es.url).toContain('marketplace=uk%2Cde'); // url encoded comma
  });

  it('does not expose progress from the previous query', () => {
    const { result, rerender } = renderHook(
      ({ query }) => useHydrationStream({ query }),
      { initialProps: { query: 'iphone' } },
    );
    const firstSource = MockEventSource.instances[0];

    act(() => {
      firstSource.triggerMessage({
        cached: true,
        pendingCount: 5,
        hydratedCount: 3,
        totalMarketplaceSlots: 8,
      });
    });
    expect(result.current.totalMarketplaceSlots).toBe(8);

    rerender({ query: 'headphones' });

    expect(result.current.pendingCount).toBe(0);
    expect(result.current.hydratedCount).toBe(0);
    expect(result.current.totalMarketplaceSlots).toBe(0);
  });
});
