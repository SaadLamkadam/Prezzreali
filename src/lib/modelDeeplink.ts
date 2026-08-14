/**
 * MODEL DEEP-LINKING SYSTEM
 *
 * Generates SEO-friendly URLs for model combinations:
 * /compare?discovery=iphone&model=iPhone%2015%20Pro
 *
 * Enables bookmarking, sharing, and direct navigation to specific
 * discovery explorations
 */

export interface ModelDeeplink {
  url: string;
  searchParams: URLSearchParams;
  discoveryQuery: string;
  selectedModel: string;
}

export interface ModelNavigationCard {
  model: string;
  brand: string;
  specs?: string;
  url: string;
  isSelected?: boolean;
}

/**
 * Generate deep-link URL for a specific model discovery
 *
 * Examples:
 * - iphone → /compare?discovery=iphone&model=iPhone%2015%20Pro
 * - macbook → /compare?discovery=macbook&model=MacBook%20Air%2014%22
 */
export function generateModelDeeplink(
  discoveryQuery: string,
  selectedModel: string
): ModelDeeplink {
  const params = new URLSearchParams();
  params.set('discovery', discoveryQuery.toLowerCase().trim());
  params.set('model', selectedModel.trim());

  return {
    url: `/compare?${params.toString()}`,
    searchParams: params,
    discoveryQuery: discoveryQuery.toLowerCase().trim(),
    selectedModel: selectedModel.trim(),
  };
}

/**
 * Parse deep-link URL to extract discovery query and model
 */
export function parseModelDeeplink(
  urlParams: URLSearchParams
): {
  discoveryQuery: string | null;
  selectedModel: string | null;
} | null {
  const discovery = urlParams.get('discovery');
  const model = urlParams.get('model');

  if (!discovery || !model) {
    return null;
  }

  return {
    discoveryQuery: discovery,
    selectedModel: model,
  };
}

/**
 * Generate exploration navigation card from model data
 *
 * Used for "Explore other [brand] models" section below comparison
 */
export function createModelNavCard(
  model: string,
  brand: string,
  discoveryQuery: string,
  specs?: string,
  isSelected: boolean = false
): ModelNavigationCard {
  const { url } = generateModelDeeplink(discoveryQuery, model);

  return {
    model,
    brand,
    specs,
    url,
    isSelected,
  };
}

/**
 * Generate set of navigation cards for related models
 *
 * Used to show: "Explore these other iPhone models"
 * after user selects a specific model
 */
export function generateRelatedModelCards(
  selectedModel: string,
  allModels: Array<{ name: string; specs?: string }>,
  discoveryQuery: string
): ModelNavigationCard[] {
  return allModels.map((m) =>
    createModelNavCard(m.name, discoveryQuery, discoveryQuery, m.specs, m.name === selectedModel)
  );
}

/**
 * Create shareable link for a discovery state
 *
 * Includes additional context for social sharing
 */
export function generateShareLink(
  discoveryQuery: string,
  selectedModel: string,
  baseUrl: string = typeof window !== 'undefined'
    ? window.location.origin
    : 'https://malta-price-compare.com'
): string {
  const { url } = generateModelDeeplink(discoveryQuery, selectedModel);
  return `${baseUrl}${url}`;
}

/**
 * Generate SEO-friendly page title for model discovery
 */
export function generateModelPageTitle(
  discoveryQuery: string,
  selectedModel: string
): string {
  return `${selectedModel} Price Comparison - Malta Price Compare`;
}

/**
 * Generate SEO-friendly page description
 */
export function generateModelPageDescription(
  discoveryQuery: string,
  selectedModel: string
): string {
  return `Compare ${selectedModel} prices across European marketplaces. Find the best deal with delivery to Malta.`;
}

/**
 * Search-engine friendly canonical URL
 * Prevents duplicate content issues
 */
export function generateCanonicalUrl(
  discoveryQuery: string,
  selectedModel: string
): string {
  // Sort query parameters for consistent canonical URLs
  const params = new URLSearchParams();
  params.set('discovery', discoveryQuery.toLowerCase().trim());
  params.set('model', selectedModel.trim());

  // Sort keys
  const sorted = new URLSearchParams(
    Array.from(params.entries()).sort()
  );

  return `https://malta-price-compare.com/compare?${sorted.toString()}`;
}

/**
 * URL-safe encoding helpers
 */
export const urlEncoder = {
  /**
   * Encode model name for URL parameter
   */
  encodeModel(model: string): string {
    return encodeURIComponent(model);
  },

  /**
   * Decode model name from URL parameter
   */
  decodeModel(encoded: string): string {
    try {
      return decodeURIComponent(encoded);
    } catch {
      return encoded; // Fallback to original if decode fails
    }
  },

  /**
   * Encode query for URL parameter
   */
  encodeQuery(query: string): string {
    return encodeURIComponent(query.toLowerCase().trim());
  },

  /**
   * Decode query from URL parameter
   */
  decodeQuery(encoded: string): string {
    try {
      return decodeURIComponent(encoded);
    } catch {
      return encoded;
    }
  },
};

/**
 * BROWSER HISTORY MANAGEMENT
 *
 * Integrates with React Router and browser history
 * to enable back button navigation through discovery states
 */

export interface HistoryState {
  mode: 'exploration' | 'transition' | 'comparison';
  query: string;
  selectedModel?: string;
  timestamp: number;
}

/**
 * Create browser history entry for discovery state
 */
export function pushDiscoveryState(
  discoveryQuery: string,
  mode: 'exploration' | 'transition' | 'comparison',
  selectedModel?: string
): void {
  if (typeof window === 'undefined') return;

  const state: HistoryState = {
    mode,
    query: discoveryQuery,
    selectedModel,
    timestamp: Date.now(),
  };

  // Use window.history.pushState for SPA navigation tracking
  // Real implementation would use React Router's history
  window.history.pushState(state, '', window.location.href);
}

/**
 * DEEP-LINKING INTEGRATION POINTS
 *
 * Usage in components:
 *
 * 1. Model Selection (DiscoveryExploration.tsx):
 *    onClick={()=> {
 *      const deeplink = generateModelDeeplink(query, model.name);
 *      navigate(deeplink.url);
 *    }}
 *
 * 2. Related Models (Below PriceComparisonTable):
 *    {relatedModels.map(m =>
 *      <a href={createModelNavCard(m, query, query).url}>
 *        {m}
 *      </a>
 *    )}
 *
 * 3. SEO (App root or page head):
 *    <title>{generateModelPageTitle(query, model)}</title>
 *    <meta name="description" content={generateModelPageDescription(query, model)} />
 *    <link rel="canonical" href={generateCanonicalUrl(query, model)} />
 *
 * 4. Social Sharing:
 *    navigator.share?.({
 *      title: generateModelPageTitle(query, model),
 *      text: generateModelPageDescription(query, model),
 *      url: generateShareLink(query, model)
 *    })
 */

/**
 * ANALYTICS FOR DEEP-LINKING
 *
 * Track:
 * - Which model combinations get bookmarked
 * - Deep-link share rates
 * - Referral traffic from social sharing
 * - Direct deep-link navigation patterns
 */

export interface DeeplinkAnalytics {
  deeplinksCreated: number;
  deeplinksClicked: number;
  deeplinksShared: number;
  mostPopularDeeplinks: Array<{
    discoveryQuery: string;
    selectedModel: string;
    clicks: number;
  }>;
  referralSources: Array<{
    source: string;
    clicks: number;
  }>;
}

/**
 * Track deep-link usage for analytics
 */
class DeeplinkTracker {
  private deeplinks = new Map<
    string,
    { clicks: number; shared: number; created: Date }
  >();

  trackCreation(discoveryQuery: string, selectedModel: string): void {
    const key = `${discoveryQuery}|${selectedModel}`;
    const existing = this.deeplinks.get(key) || {
      clicks: 0,
      shared: 0,
      created: new Date(),
    };
    this.deeplinks.set(key, {
      ...existing,
      clicks: existing.clicks + 1,
    });
  }

  trackShare(discoveryQuery: string, selectedModel: string): void {
    const key = `${discoveryQuery}|${selectedModel}`;
    const existing = this.deeplinks.get(key) || {
      clicks: 0,
      shared: 0,
      created: new Date(),
    };
    this.deeplinks.set(key, {
      ...existing,
      shared: existing.shared + 1,
    });
  }

  getMetrics(): DeeplinkAnalytics {
    const entries = Array.from(this.deeplinks.entries());

    return {
      deeplinksCreated: entries.length,
      deeplinksClicked: entries.reduce((sum, [, data]) => sum + data.clicks, 0),
      deeplinksShared: entries.reduce((sum, [, data]) => sum + data.shared, 0),
      mostPopularDeeplinks: entries
        .map(([key, data]) => {
          const [discoveryQuery, selectedModel] = key.split('|');
          return { discoveryQuery, selectedModel, clicks: data.clicks };
        })
        .sort((a, b) => b.clicks - a.clicks)
        .slice(0, 10),
      referralSources: [], // Populated from analytics backend
    };
  }
}

export const deeplinkTracker = new DeeplinkTracker();
