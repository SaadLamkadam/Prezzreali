/**
 * DISCOVERY SEARCH ENGINE
 *
 * Purpose: discover candidate products from Amazon search pages only.
 *
 * Constraints:
 * - Fetch only /s?k= pages
 * - Extract only explicit data from search results
 * - Ignore accessories, bundles, and refurbished items
 * - Do not calculate prices or claim availability
 * - Return candidates for resolver handoff before display
 */

export type DiscoveryMarketplace = 'de' | 'it' | 'fr' | 'es' | 'co.uk';

export interface DiscoveryCandidate {
  asin: string;
  marketplace: DiscoveryMarketplace;
  title: string;
  image_url: string | null;
  detected_brand: string | null;
  detected_model: string | null;
  detected_generation: number | null;
  detected_screen_size: number | null;
  source: 'discovery';
}

export interface DiscoveryResult {
  query: string;
  candidates: DiscoveryCandidate[];
}

const SUPPORTED_MARKETPLACES: readonly DiscoveryMarketplace[] = [
  'de',
  'it',
  'fr',
  'es',
  'co.uk',
];

const ACCESSORY_OR_NON_PRIMARY_PATTERNS = [
  /\baccessor(?:y|ies)\b/i,
  /\baccesorio(?:s)?\b/i,
  /\baccessoire(?:s)?\b/i,
  /\bzubeh[öo]r\b/i,
  /\bcable\b/i,
  /\bcharger\b/i,
  /\bcargador(?:es)?\b/i,
  /\bchargeur(?:s)?\b/i,
  /\bladeger[aä]t(?:e)?\b/i,
  /\bcase\b/i,
  /\bfunda(?:s)?\b/i,
  /\bcustodia(?:e)?\b/i,
  /\bcoque(?:s)?\b/i,
  /\bh[üu]lle(?:n)?\b/i,
  /\b[ée]tui(?:s)?\b/i,
  /\bcover\b/i,
  /\bscreen\s+protector\b/i,
  /\bprotector(?:es)? de pantalla\b/i,
  /\bprotector(?:i)? schermo\b/i,
  /\bprot[eé]ge[- ](?:ecran|cran)\b/i,
  /\bschutzfolie\b/i,
  /\bpower\s+adapter\b/i,
  /\bstand\b/i,
  /\bmount\b/i,
  /\bholder\b/i,
  /\bskin\b/i,
  /\bsleeve\b/i,
  /\bbundle\b/i,
  /\bpack\b/i,
  /\bkit\b/i,
  /\brefurbished\b/i,
  /\brenewed\b/i,
  /\brenew\b/i,
  /\bused\b/i,
  /\bpre-?owned\b/i,
];

const SPONSORED_PATTERNS = [
  /\bsponsored\b/i,
  /\bsponsorisé\b/i,
  /\bsponsorizzato\b/i,
  /\bsponsored\b/i,
  /\bgesponsert\b/i,
];

const KNOWN_BRANDS = [
  'Apple',
  'Samsung',
  'Sony',
  'Google',
  'Microsoft',
  'Xiaomi',
  'Lenovo',
  'ASUS',
  'Acer',
  'Dell',
  'HP',
  'Huawei',
  'Honor',
  'OnePlus',
  'Nothing',
  'Anker',
] as const;

interface RawSearchItem {
  asin: string;
  title: string;
  imageUrl: string | null;
  textBlob: string;
}

interface BackendDiscoveryCandidate {
  asin?: string;
  title?: string;
  image?: string | null;
  marketplace?: string | null;
  sourceMarketplaces?: string[];
}

interface BackendDiscoveryResponse {
  candidates?: BackendDiscoveryCandidate[];
}

function isSupportedMarketplace(value: string): value is DiscoveryMarketplace {
  return SUPPORTED_MARKETPLACES.includes(value as DiscoveryMarketplace);
}

function toBackendMarketplace(marketplace: DiscoveryMarketplace): string {
  return marketplace === 'co.uk' ? 'uk' : marketplace;
}

function fromBackendMarketplace(marketplace: string): DiscoveryMarketplace | null {
  const normalized = marketplace.trim().toLowerCase();
  if (normalized === 'uk') return 'co.uk';
  return isSupportedMarketplace(normalized) ? normalized : null;
}

function buildSearchUrl(query: string, marketplace: DiscoveryMarketplace): string {
  return `https://www.amazon.${marketplace}/s?k=${encodeURIComponent(query)}`;
}

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function shouldExcludeItem(raw: RawSearchItem): boolean {
  const haystack = `${raw.title} ${raw.textBlob}`;

  if (SPONSORED_PATTERNS.some((pattern) => pattern.test(haystack))) {
    return true;
  }

  return ACCESSORY_OR_NON_PRIMARY_PATTERNS.some((pattern) => pattern.test(haystack));
}

function extractBrand(title: string): string | null {
  for (const brand of KNOWN_BRANDS) {
    const pattern = new RegExp(`\\b${brand.replace(/[.*+?^${}()|[\\]\\]/g, '\\\\$&')}\\b`, 'i');
    if (pattern.test(title)) {
      return brand;
    }
  }

  return null;
}

function extractModel(title: string): string | null {
  const patterns = [
    /\b(iPhone\s+\d+(?:\s+Pro(?:\s+Max)?)?)\b/i,
    /\b(iPad\s+(?:Pro|Air|Mini)(?:\s+\d+(?:st|nd|rd|th)?\s+Gen(?:eration)?)?)\b/i,
    /\b(MacBook\s+(?:Air|Pro))\b/i,
    /\b(AirPods\s+(?:Pro|Max|\d+))\b/i,
    /\b(Galaxy\s+S\d+(?:\s+Ultra|\s+Plus)?)\b/i,
    /\b(Pixel\s+\d+(?:\s+Pro|\s+a)?)\b/i,
    /\b(Surface\s+(?:Pro|Laptop|Go)(?:\s+\d+)?)\b/i,
  ];

  for (const pattern of patterns) {
    const match = title.match(pattern);
    if (match?.[1]) {
      return normalizeWhitespace(match[1]);
    }
  }

  return null;
}

function extractGeneration(title: string): number | null {
  const patterns = [
    /\b(\d+)(?:st|nd|rd|th)\s+gen(?:eration)?\b/i,
    /\bgen(?:eration)?\s*(\d+)\b/i,
  ];

  for (const pattern of patterns) {
    const match = title.match(pattern);
    if (match?.[1]) {
      const parsed = Number.parseInt(match[1], 10);
      if (!Number.isNaN(parsed)) {
        return parsed;
      }
    }
  }

  return null;
}

function extractScreenSize(title: string): number | null {
  const patterns = [
    /\b(\d+(?:\.\d+)?)\s*(?:inch|inches|in)\b/i,
    /\b(\d+(?:\.\d+)?)\s*(?:"|”|')\b/,
  ];

  for (const pattern of patterns) {
    const match = title.match(pattern);
    if (match?.[1]) {
      const parsed = Number.parseFloat(match[1]);
      if (!Number.isNaN(parsed) && parsed > 3 && parsed < 100) {
        return Number(parsed.toFixed(1));
      }
    }
  }

  return null;
}

function parseSearchResultsWithDom(html: string): RawSearchItem[] {
  if (typeof DOMParser === 'undefined') {
    return [];
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const rows = Array.from(
    doc.querySelectorAll<HTMLElement>('[data-component-type="s-search-result"][data-asin]')
  );

  const items: RawSearchItem[] = [];

  for (const row of rows) {
    const asin = row.getAttribute('data-asin')?.trim() ?? '';
    if (!/^[A-Z0-9]{10}$/i.test(asin)) {
      continue;
    }

    const title = normalizeWhitespace(
      row.querySelector('h2 a span')?.textContent ?? row.querySelector('h2')?.textContent ?? ''
    );

    if (!title) {
      continue;
    }

    const imageUrl = row.querySelector<HTMLImageElement>('img.s-image')?.getAttribute('src') ?? null;

    items.push({
      asin: asin.toUpperCase(),
      title,
      imageUrl,
      textBlob: normalizeWhitespace(row.textContent ?? ''),
    });
  }

  return items;
}

function parseSearchResultsFallback(html: string): RawSearchItem[] {
  const results: RawSearchItem[] = [];
  const rowPattern = /<div[^>]*data-component-type="s-search-result"[^>]*data-asin="([A-Za-z0-9]{10})"[^>]*>([\s\S]*?)<\/div>/gi;

  let match: RegExpExecArray | null;

  while ((match = rowPattern.exec(html)) !== null) {
    const asin = match[1].toUpperCase();
    const block = match[2] ?? '';

    const titleMatch = block.match(/<h2[^>]*>[\s\S]*?<span[^>]*>([\s\S]*?)<\/span>/i);
    const imageMatch = block.match(/<img[^>]*class="[^"]*s-image[^"]*"[^>]*src="([^"]+)"/i);

    const title = normalizeWhitespace((titleMatch?.[1] ?? '').replace(/<[^>]+>/g, ' '));
    if (!title) {
      continue;
    }

    const textBlob = normalizeWhitespace(block.replace(/<[^>]+>/g, ' '));

    results.push({
      asin,
      title,
      imageUrl: imageMatch?.[1] ?? null,
      textBlob,
    });
  }

  return results;
}

function parseSearchResults(html: string): RawSearchItem[] {
  const domResults = parseSearchResultsWithDom(html);
  if (domResults.length > 0) {
    return domResults;
  }
  return parseSearchResultsFallback(html);
}

async function discoverFromMarketplace(
  query: string,
  marketplace: DiscoveryMarketplace
): Promise<DiscoveryCandidate[]> {
  try {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : undefined;
    const timeout = controller
      ? setTimeout(() => controller.abort(), 7000)
      : null;

    const response = await fetch(buildSearchUrl(query, marketplace), {
      method: 'GET',
      signal: controller?.signal,
    });

    if (timeout) {
      clearTimeout(timeout);
    }

    if (!response.ok) {
      return [];
    }

    const html = await response.text();
    const rawItems = parseSearchResults(html);

    const candidates: DiscoveryCandidate[] = [];

    for (const raw of rawItems) {
      if (shouldExcludeItem(raw)) {
        continue;
      }

      candidates.push({
        asin: raw.asin,
        marketplace,
        title: raw.title,
        image_url: raw.imageUrl,
        detected_brand: extractBrand(raw.title),
        detected_model: extractModel(raw.title),
        detected_generation: extractGeneration(raw.title),
        detected_screen_size: extractScreenSize(raw.title),
        source: 'discovery',
      });

      if (candidates.length >= 20) {
        break;
      }
    }

    return candidates;
  } catch {
    return [];
  }
}

async function discoverViaBackend(
  query: string,
  marketplaces: DiscoveryMarketplace[]
): Promise<DiscoveryCandidate[] | null> {
  const endpoint = import.meta.env.VITE_SCRAPER_ENDPOINT;
  if (!endpoint) return null;

  const response = await fetch(`${endpoint}/search`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      query,
      marketplaces: marketplaces.map(toBackendMarketplace),
    }),
  });

  if (!response.ok) {
    throw new Error(`Discovery backend failed: HTTP ${response.status}`);
  }

  const payload = (await response.json()) as BackendDiscoveryResponse;
  const backendCandidates = Array.isArray(payload.candidates) ? payload.candidates : [];
  const mapped: DiscoveryCandidate[] = [];

  for (const candidate of backendCandidates) {
    const asin = String(candidate.asin || '').trim().toUpperCase();
    const title = normalizeWhitespace(String(candidate.title || ''));
    if (!/^[A-Z0-9]{10}$/.test(asin) || !title) continue;
    if (
      shouldExcludeItem({
        asin,
        title,
        imageUrl: candidate.image ?? null,
        textBlob: title,
      })
    ) {
      continue;
    }

    const marketplacesFromCandidate = [
      candidate.marketplace,
      ...(candidate.sourceMarketplaces || []),
    ]
      .filter(Boolean)
      .map((mp) => fromBackendMarketplace(String(mp)))
      .filter((mp): mp is DiscoveryMarketplace => mp !== null);

    const uniqueMarkets = marketplacesFromCandidate.length > 0
      ? Array.from(new Set(marketplacesFromCandidate))
      : [];

    for (const marketplace of uniqueMarkets) {
      mapped.push({
        asin,
        marketplace,
        title,
        image_url: candidate.image || null,
        detected_brand: extractBrand(title),
        detected_model: extractModel(title),
        detected_generation: extractGeneration(title),
        detected_screen_size: extractScreenSize(title),
        source: 'discovery',
      });
    }
  }

  return mapped;
}

export async function discoverProducts(
  query: string,
  marketplaces: DiscoveryMarketplace[] = ['de', 'it', 'fr', 'es', 'co.uk']
): Promise<DiscoveryResult> {
  const normalizedQuery = query.trim();

  if (!normalizedQuery) {
    return {
      query,
      candidates: [],
    };
  }

  const validMarketplaces = marketplaces.filter(isSupportedMarketplace);

  let candidates: DiscoveryCandidate[] = [];

  try {
    const backendCandidates = await discoverViaBackend(normalizedQuery, validMarketplaces);
    if (backendCandidates) {
      candidates = backendCandidates;
    } else {
      const marketplaceResults = await Promise.all(
        validMarketplaces.map((marketplace) => discoverFromMarketplace(normalizedQuery, marketplace))
      );
      candidates = marketplaceResults.flat();
    }
  } catch {
    const marketplaceResults = await Promise.all(
      validMarketplaces.map((marketplace) => discoverFromMarketplace(normalizedQuery, marketplace))
    );
    candidates = marketplaceResults.flat();
  }

  const deduped = Array.from(
    new Map(
      candidates.map((candidate) => [`${candidate.asin}:${candidate.marketplace}`, candidate])
    ).values()
  );

  return {
    query: normalizedQuery,
    candidates: deduped,
  };
}

export function groupCandidatesByModel(
  candidates: DiscoveryCandidate[]
): Map<string, DiscoveryCandidate[]> {
  const grouped = new Map<string, DiscoveryCandidate[]>();

  for (const candidate of candidates) {
    const modelKey = candidate.detected_model || candidate.title;

    if (!grouped.has(modelKey)) {
      grouped.set(modelKey, []);
    }

    grouped.get(modelKey)!.push(candidate);
  }

  return grouped;
}

export function getUniqueProductModels(
  candidates: DiscoveryCandidate[]
): DiscoveryCandidate[] {
  const seen = new Set<string>();
  const unique: DiscoveryCandidate[] = [];

  for (const candidate of candidates) {
    if (!seen.has(candidate.asin)) {
      seen.add(candidate.asin);
      unique.push(candidate);
    }
  }

  return unique;
}
