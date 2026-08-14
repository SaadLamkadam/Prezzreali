/**
 * DISCOVERY ANALYTICS TRACKER
 *
 * Tracks user journey through discovery flow:
 * Search Query → Model Selection → Price Comparison
 *
 * Enables monitoring of conversion funnels and user behavior
 */

import { logger } from './logger';

// ---------------------------------------------------------------------------
// Analytics enable/disable guard.
// We disable analytics when the API is known-unreachable so we don't flood
// the browser console with CORS errors on every navigation.
// ---------------------------------------------------------------------------
let analyticsDisabled = false;

function isLocalhostUrl(url: string | undefined): boolean {
  if (!url) return false;
  return /^https?:\/\/(localhost|127\.0\.0\.1)/i.test(url);
}

function shouldSendAnalytics(): boolean {
  if (analyticsDisabled) return false;
  if (typeof window === 'undefined') return false;

  // If the deployed site is HTTPS but the API URL points at localhost,
  // browsers will block the request anyway — disable up front.
  const apiUrl = (import.meta.env.VITE_API_URL as string | undefined) || '';
  const onHttps = window.location.protocol === 'https:';
  if (onHttps && isLocalhostUrl(apiUrl)) {
    analyticsDisabled = true;
    return false;
  }
  return true;
}

function disableAnalytics(): void {
  analyticsDisabled = true;
}

export type EventType =
  | 'discovery_search'
  | 'discovery_exploration_view'
  | 'discovery_model_select'
  | 'discovery_transition_start'
  | 'discovery_transition_complete'
  | 'discovery_comparison_view'
  | 'discovery_error'
  | 'discovery_cache_hit'
  | 'discovery_cache_miss'
  | 'experiment_exposure'
  | 'experiment_conversion'
  | 'share_initiated'
  | 'share_completed';

export interface AnalyticsEvent {
  type: EventType;
  timestamp: number;
  sessionId: string;
  userId?: string;
  data: Record<string, unknown>;
  duration?: number; // milliseconds since session start
}

export interface DiscoveryFunnelMetrics {
  searches: number;
  explorations: number;
  modelSelections: number;
  completions: number;
  conversionRate: number; // exploratio→selection→comparison
  averageTimeInExploration: number;
  averageTimeInTransition: number;
  errorRate: number;
  cacheHitRate: number;
}

/**
 * Session-based analytics tracker
 * One instance per user session
 */
class AnalyticsTracker {
  private sessionId: string;
  private userId: string | undefined;
  private events: AnalyticsEvent[] = [];
  private sessionStartTime: number;
  private maxEvents = 500; // Prevent memory overflow

  constructor() {
    this.sessionId = this.generateSessionId();
    this.sessionStartTime = Date.now();
  }

  /**
   * Generate unique session ID
   */
  private generateSessionId(): string {
    return `session_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  /**
   * Set user ID (if authenticated)
   */
  setUserId(userId: string): void {
    this.userId = userId;
  }

  /**
   * Track an event
   */
  trackEvent(type: EventType, data: Record<string, unknown>): void {
    const event: AnalyticsEvent = {
      type,
      timestamp: Date.now(),
      sessionId: this.sessionId,
      userId: this.userId,
      data,
      duration: Date.now() - this.sessionStartTime,
    };

    this.events.push(event);

    // Prevent memory issues
    if (this.events.length > this.maxEvents) {
      this.events.shift();
    }

    // Send to backend (non-blocking)
    this.sendEventToBackend(event).catch((error) => {
      logger.error('Failed to send analytics event:', error);
    });
  }

  /**
   * Send event to backend analytics service
   * Backend URL would typically be configured in environment
   */
  private async sendEventToBackend(event: AnalyticsEvent): Promise<void> {
    if (!shouldSendAnalytics()) return;

    const analyticsEndpoint = (import.meta.env.VITE_ANALYTICS_ENDPOINT as string | undefined)
      || `${import.meta.env.VITE_API_URL || ''}/api/analytics`;

    try {
      await fetch(analyticsEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(event),
        keepalive: true,
      });
    } catch {
      // Silently disable for the rest of this session so we don't flood the console.
      disableAnalytics();
    }
  }

  /**
   * Get events for current session
   */
  getSessionEvents(): AnalyticsEvent[] {
    return this.events;
  }

  /**
   * Calculate funnel metrics from events
   */
  calculateMetrics(): DiscoveryFunnelMetrics {
    const searches = this.events.filter(
      (e) => e.type === 'discovery_search'
    ).length;
    const explorations = this.events.filter(
      (e) => e.type === 'discovery_exploration_view'
    ).length;
    const selections = this.events.filter(
      (e) => e.type === 'discovery_model_select'
    ).length;
    const completions = this.events.filter(
      (e) => e.type === 'discovery_comparison_view'
    ).length;
    const errors = this.events.filter((e) => e.type === 'discovery_error')
      .length;
    const cacheHits = this.events.filter((e) => e.type === 'discovery_cache_hit')
      .length;
    const cacheMisses = this.events.filter(
      (e) => e.type === 'discovery_cache_miss'
    ).length;

    // Calculate durations
    const explorationDurations = this.events
      .filter((e) => e.type === 'discovery_transition_start')
      .map((e) => {
        const completion = this.events.find(
          (c) =>
            c.type === 'discovery_transition_complete' &&
            c.data.sessionId === e.sessionId &&
            c.timestamp > e.timestamp
        );
        return completion
          ? completion.timestamp - e.timestamp
          : 0;
      })
      .filter((d) => d > 0);

    return {
      searches,
      explorations,
      modelSelections: selections,
      completions,
      conversionRate:
        searches > 0 ? (completions / searches) * 100 : 0,
      averageTimeInExploration:
        explorationDurations.length > 0
          ? explorationDurations.reduce((a, b) => a + b, 0) /
            explorationDurations.length
          : 0,
      averageTimeInTransition: 1500, // Fixed in current implementation
      errorRate: searches > 0 ? (errors / searches) * 100 : 0,
      cacheHitRate:
        cacheHits + cacheMisses > 0
          ? (cacheHits / (cacheHits + cacheMisses)) * 100
          : 0,
    };
  }

  /**
   * Export session data for debugging
   */
  exportSessionData(): object {
    return {
      sessionId: this.sessionId,
      userId: this.userId,
      duration: Date.now() - this.sessionStartTime,
      events: this.events,
      metrics: this.calculateMetrics(),
    };
  }
}

// Singleton instance
export const analyticsTracker = new AnalyticsTracker();

/**
 * ANALYTICS EVENT HELPERS
 * Well-typed event tracking functions
 */

export function trackDiscoverySearch(
  query: string,
  isGeneric: boolean,
  experiment?: { experiment: string; variant: string }
): void {
  analyticsTracker.trackEvent('discovery_search', {
    query,
    isGeneric,
    queryLength: query.length,
    experiment,
  });
}

export function trackExplorationView(
  query: string,
  candidateCount: number
): void {
  analyticsTracker.trackEvent('discovery_exploration_view', {
    query,
    candidateCount,
  });
}

export function trackModelSelection(
  query: string,
  selectedModel: string,
  asin: string
): void {
  analyticsTracker.trackEvent('discovery_model_select', {
    query,
    selectedModel,
    asin,
  });
}

export function trackTransitionStart(selectedModel: string): void {
  analyticsTracker.trackEvent('discovery_transition_start', {
    model: selectedModel,
  });
}

export function trackTransitionComplete(asin: string): void {
  analyticsTracker.trackEvent('discovery_transition_complete', {
    asin,
  });
}

export function trackComparisonView(asin: string, matchCount: number): void {
  analyticsTracker.trackEvent('discovery_comparison_view', {
    asin,
    matchCount,
  });
}

export function trackDiscoveryError(
  query: string,
  errorMessage: string
): void {
  analyticsTracker.trackEvent('discovery_error', {
    query,
    error: errorMessage,
  });
}

export function trackCacheHit(query: string): void {
  analyticsTracker.trackEvent('discovery_cache_hit', {
    query,
  });
}

export function trackShareInitiated(asin: string): void {
  analyticsTracker.trackEvent('share_initiated', { asin });
}

export function trackShareCompleted(
  asin: string,
  channel: 'native' | 'clipboard'
): void {
  analyticsTracker.trackEvent('share_completed', { asin, channel });
}

export function trackCacheMiss(query: string): void {
  analyticsTracker.trackEvent('discovery_cache_miss', {
    query,
  });
}

export function trackExperimentExposure(
  experiment: string,
  variant: string,
  surface: string
): void {
  analyticsTracker.trackEvent('experiment_exposure', {
    experiment,
    variant,
    surface,
  });
}

export function trackExperimentConversion(
  experiment: string,
  variant: string,
  goal: string,
  data: Record<string, unknown> = {}
): void {
  analyticsTracker.trackEvent('experiment_conversion', {
    experiment,
    variant,
    goal,
    ...data,
  });
}

/**
 * BACKEND INTEGRATION
 *
 * Backend should collect these events and:
 * 1. Calculate funnel metrics
 * 2. Identify drop-off points
 * 3. Track most popular searches
 * 4. Monitor error rates
 * 5. Measure cache effectiveness
 * 6. Identify user segments by conversion rate
 *
 * Sample dashboard metrics:
 * - Discovery → Selection conversion rate
 * - Average time in exploration
 * - Most popular search queries
 * - Error frequency by marketplace
 * - Cache hit rate trends
 * - User flow visualization
 */

/**
 * BATCH EVENT SENDING
 * Queue events and send periodically to reduce API calls
 */

class EventQueue {
  private queue: AnalyticsEvent[] = [];
  private flushInterval: NodeJS.Timeout | null = null;
  private maxQueueSize = 50;
  private flushIntervalMs = 10000; // 10 seconds

  constructor() {
    this.startAutoFlush();
  }

  private startAutoFlush(): void {
    this.flushInterval = setInterval(() => {
      this.flush();
    }, this.flushIntervalMs);
  }

  addEvent(event: AnalyticsEvent): void {
    this.queue.push(event);

    // Flush if queue is full
    if (this.queue.length >= this.maxQueueSize) {
      this.flush();
    }
  }

  async flush(): Promise<void> {
    if (this.queue.length === 0) return;
    if (!shouldSendAnalytics()) {
      this.queue = [];
      return;
    }

    const eventsToSend = [...this.queue];
    this.queue = [];

    try {
      const analyticsEndpoint = (import.meta.env.VITE_ANALYTICS_ENDPOINT as string | undefined)
        || `${import.meta.env.VITE_API_URL || ''}/api/analytics/batch`;

      await fetch(analyticsEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events: eventsToSend }),
        keepalive: true,
      });
    } catch {
      // Drop the batch and disable analytics for this session — never retry against
      // a known-unreachable endpoint to avoid flooding console with CORS errors.
      disableAnalytics();
    }
  }

  destroy(): void {
    if (this.flushInterval) {
      clearInterval(this.flushInterval);
    }
    this.flush();
  }
}

export const eventQueue = new EventQueue();

// Auto-flush on page unload
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', () => {
    eventQueue.flush();
  });
}
