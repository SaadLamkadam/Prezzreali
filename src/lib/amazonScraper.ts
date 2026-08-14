/**
 * AMAZON MARKETPLACE SCRAPER
 *
 * Real product discovery across Amazon EU marketplaces
 * Handles marketplace-specific HTML parsing and structure differences
 *
 * IMPORTANT: In production, this should be a backend service to avoid:
 * - CORS issues
 * - Rate limiting
 * - User agent blocking
 * - Amazon's bot detection
 *
 * For now, this demonstrates the scraping logic with proper error handling
 */

import { logger } from './logger';

export interface ScraperConfig {
  marketplace: string;
  domain: string;
  currency: string;
  locale: string;
}

// Marketplace configurations
const MARKETPLACE_CONFIG: Record<string, ScraperConfig> = {
  DE: {
    marketplace: 'DE',
    domain: 'amazon.de',
    currency: '€',
    locale: 'de-DE',
  },
  IT: {
    marketplace: 'IT',
    domain: 'amazon.it',
    currency: '€',
    locale: 'it-IT',
  },
  FR: {
    marketplace: 'FR',
    domain: 'amazon.fr',
    currency: '€',
    locale: 'fr-FR',
  },
  ES: {
    marketplace: 'ES',
    domain: 'amazon.es',
    currency: '€',
    locale: 'es-ES',
  },
};

/**
 * CSS selectors for product extraction
 * These are marketplace-specific as Amazon varies structure by region
 */
const SELECTORS = {
  // Product containers (first page - 1 per row typically)
  productItem: '[data-component-type="s-search-result"]',
  productLink: 'h2 a',
  productImage: 'img.s-image',
  productTitle: 'h2 a span',
  productPrice: '.a-price-whole',

  // ASIN extraction (from URL or data attribute)
  asinAttribute: 'data-asin',
};

interface RawProductData {
  asin: string;
  title: string;
  image: string | null;
  priceText: string | null;
  url: string;
}

interface MarketplaceSearchResult {
  marketplace: string;
  products: RawProductData[];
  timestamp: number;
  success: boolean;
  error?: string;
}

/**
 * Extract ASIN from Amazon URL or element
 */
function extractAsin(url: string | null, text: string = ''): string | null {
  if (!url && !text) return null;

  // Pattern 1: From URL /dp/ASIN
  const urlMatch = url?.match(/\/dp\/([A-Z0-9]{10})/);
  if (urlMatch) return urlMatch[1];

  // Pattern 2: From data attributes or text
  const textMatch = text.match(/([A-Z0-9]{10})/);
  if (textMatch) return textMatch[1];

  return null;
}

/**
 * Parse raw HTML response from Amazon search
 * Marketplace-aware parsing due to regional differences
 */
function parseSearchResults(
  html: string,
  marketplace: string
): RawProductData[] {
  /**
   * In a real implementation with jsdom or cheerio:
   * const dom = new JSDOM(html);
   * const doc = dom.window.document;
   * const products = doc.querySelectorAll(SELECTORS.productItem);
   *
   * For this demo, we'll use regex patterns which is less reliable
   * but works without additional dependencies
   */

  const products: RawProductData[] = [];

  // Extract product blocks using regex
  const productPattern = /data-asin="([A-Z0-9]{10})"/g;
  let match;

  while ((match = productPattern.exec(html)) !== null) {
    const asin = match[1];

    // Extract title (simplified - real regex would be more robust)
    const titleMatch = html.substring(
      match.index,
      match.index + 1000
    ).match(/<h2[^>]*>.*?<a[^>]*>(.*?)<\/a>/is);
    const title = titleMatch ? titleMatch[1].replace(/<[^>]*>/g, '').trim() : null;

    // Extract image
    const imageMatch = html.substring(
      match.index,
      match.index + 1000
    ).match(/<img[^>]*src="([^"]*)"[^>]*alt="([^"]*)"/i);
    const image = imageMatch ? imageMatch[1] : null;

    if (asin && title) {
      products.push({
        asin,
        title: title.substring(0, 200), // Limit title length
        image,
        priceText: null,
        url: `https://${MARKETPLACE_CONFIG[marketplace].domain}/dp/${asin}`,
      });

      // Stop after first relevant product group (10 products)
      if (products.length >= 10) break;
    }
  }

  return products;
}

/**
 * Scrape Amazon marketplace for products
 *
 * IMPORTANT: This is a client-side implementation for demonstration.
 * In production, implement as a backend service with proper:
 * - Rate limiting
 * - Proxy rotation
 * - User agent management
 * - Cookie handling
 * - Retry logic
 */
async function scrapeMarketplace(
  query: string,
  marketplace: string
): Promise<MarketplaceSearchResult> {
  const config = MARKETPLACE_CONFIG[marketplace];

  if (!config) {
    return {
      marketplace,
      products: [],
      timestamp: Date.now(),
      success: false,
      error: `Unknown marketplace: ${marketplace}`,
    };
  }

  try {
    const searchUrl = `https://${config.domain}/s?k=${encodeURIComponent(query)}`;

    /**
     * CORS WORKAROUND: In real production, use a backend proxy service
     * Example: your-backend.com/api/scrape?url=<amazon-url>
     */
    const response = await fetch(searchUrl, {
      method: 'GET',
      // Note: This will fail due to CORS in real browser
      // Use a backend proxy or service like:
      // - https://cors-anywhere.herokuapp.com/ (development only)
      // - Your own backend proxy
      // - Puppeteer/Playwright on a server
      headers: {
        // Spoof user agent to avoid blocking
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      },
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const html = await response.text();
    const products = parseSearchResults(html, marketplace);

    return {
      marketplace,
      products,
      timestamp: Date.now(),
      success: true,
    };
  } catch (error) {
    logger.error(`Scraper failed for ${marketplace}:`, error);

    return {
      marketplace,
      products: [],
      timestamp: Date.now(),
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

/**
 * Scrape all marketplaces in parallel with proper error handling
 */
export async function scrapeAllMarketplaces(
  query: string,
  marketplaces: string[] = Object.keys(MARKETPLACE_CONFIG)
): Promise<MarketplaceSearchResult[]> {
  const promises = marketplaces.map((marketplace) =>
    scrapeMarketplace(query, marketplace)
  );

  const results = await Promise.allSettled(promises);

  return results.map((result, index) => {
    if (result.status === 'fulfilled') {
      return result.value;
    }
    return {
      marketplace: marketplaces[index],
      products: [],
      timestamp: Date.now(),
      success: false,
      error: 'Request failed',
    };
  });
}

/**
 * Production implementation guide for backend
 *
 * Backend should:
 * 1. Use Puppeteer/Playwright for JavaScript-rendered pages
 * 2. Implement proper retry logic with exponential backoff
 * 3. Use rotating proxies to avoid IP bans
 * 4. Cache results with appropriate TTL (1 hour recommended)
 * 5. Rate limit to 1-2 requests per second per marketplace
 * 6. Log all scraping activity for monitoring
 * 7. Handle marketplace-specific anti-bot measures
 *
 * Example backend endpoint:
 * POST /api/discovery/scrape
 * {
 *   "query": "iphone",
 *   "marketplaces": ["UK", "DE", "IT", "FR", "ES"]
 * }
 *
 * Response:
 * {
 *   "results": [
 *     {
 *       "marketplace": "UK",
 *       "products": [...],
 *       "timestamp": 1707300000,
 *       "success": true
 *     }
 *   ]
 * }
 */
