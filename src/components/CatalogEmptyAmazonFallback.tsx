import { ExternalLink } from 'lucide-react';
import { SearchBar } from '@/components/SearchBar';
import { IngestByUrl } from '@/components/IngestByUrl';
import type { Marketplace } from '@/types/product';

interface MarketplaceCard {
  marketplace: Marketplace;
  flag: string;
  name: string;
  host: string;
}

const MARKETPLACES: MarketplaceCard[] = [
  { marketplace: 'DE', flag: '🇩🇪', name: 'Amazon.de', host: 'www.amazon.de' },
  { marketplace: 'IT', flag: '🇮🇹', name: 'Amazon.it', host: 'www.amazon.it' },
  { marketplace: 'FR', flag: '🇫🇷', name: 'Amazon.fr', host: 'www.amazon.fr' },
  { marketplace: 'ES', flag: '🇪🇸', name: 'Amazon.es', host: 'www.amazon.es' },
];

interface CatalogEmptyAmazonFallbackProps {
  query: string;
  onSearch: (query: string, asin?: string, wasCleaned?: boolean) => void;
}

/**
 * Zero-results empty state for the compare page. Surfaces direct
 * marketplace-search links for each EU Amazon storefront, then lets the
 * user paste a product URL to feed the catalog ingest pipeline.
 *
 * Per the catalog search truth rules, a zero-result catalog hit must not
 * imply market absence — these cards make that explicit by routing the
 * user to the real marketplace search.
 */
export function CatalogEmptyAmazonFallback({ query, onSearch }: CatalogEmptyAmazonFallbackProps) {
  return (
    <div className="space-y-6 animate-empty-state-enter">
      <h2 className="text-lg font-semibold text-foreground">
        No results in our catalog for &ldquo;{query}&rdquo;
      </h2>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3" data-testid="amazon-search-fallback">
        {MARKETPLACES.map((mp) => {
          const href = `https://${mp.host}/s?k=${encodeURIComponent(query)}`;
          return (
            <a
              key={mp.marketplace}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-xl border border-border bg-card px-4 py-4 flex flex-col items-start gap-1 transition-colors hover:bg-secondary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              <span className="text-xl" aria-hidden="true">
                {mp.flag}
              </span>
              <span className="text-sm font-medium text-foreground">{mp.name}</span>
              <span className="flex items-center gap-1 text-xs text-primary">
                Search
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </span>
            </a>
          );
        })}
      </div>

      <div className="space-y-2 pt-2">
        <p className="text-sm text-muted-foreground">
          Paste the product URL here to compare prices
        </p>
        <SearchBar onSearch={onSearch} initialQuery="" />
        <IngestByUrl initialQuery={query} />
      </div>
    </div>
  );
}
