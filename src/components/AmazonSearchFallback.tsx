import { useEffect, useState } from 'react';
import { ExternalLink, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { searchApi, type MarketplaceSearchLink } from '@/lib/api';
import { MARKETPLACE_FLAGS, MARKETPLACE_NAMES } from '@/types/product';
import { useLocale } from '@/lib/i18n/LocaleContext';

interface AmazonSearchFallbackProps {
  query: string;
  marketplaceLinks?: MarketplaceSearchLink[];
  variant?: 'full' | 'partial';
}

/**
 * Shown when our local catalog has no match for the query.
 * Lets the user search the same query directly on each EU Amazon marketplace
 * — affiliate tag is appended server-side, so clicks still earn commission
 * even when we don't have the product in our catalog yet.
 */
export function AmazonSearchFallback({ query, marketplaceLinks: propsLinks, variant = 'full' }: AmazonSearchFallbackProps) {
  const { t } = useLocale();
  const [links, setLinks] = useState<MarketplaceSearchLink[]>(propsLinks || []);
  const [isLoading, setIsLoading] = useState(!propsLinks);

  useEffect(() => {
    if (propsLinks) {
      setLinks(propsLinks);
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    setIsLoading(true);
    searchApi
      .query(query)
      .then((res) => {
        if (cancelled) return;
        if (res.mode === 'amazon-search' && res.marketplaceLinks) {
          setLinks(res.marketplaceLinks);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [query, propsLinks]);

  if (isLoading) {
    return (
      <div className="rounded-2xl border border-border bg-card p-6 max-w-3xl mx-auto">
        <div className="h-5 bg-muted rounded w-2/3 mb-4 animate-pulse" />
        <div className="grid sm:grid-cols-2 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-12 bg-muted rounded animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  // Fallback: generate Amazon search links if none are available
  let displayLinks = links.length > 0 ? links : [
    { marketplace: 'DE', url: `https://www.amazon.de/s?k=${encodeURIComponent(query)}`, hasAffiliateTag: false },
    { marketplace: 'IT', url: `https://www.amazon.it/s?k=${encodeURIComponent(query)}`, hasAffiliateTag: false },
    { marketplace: 'FR', url: `https://www.amazon.fr/s?k=${encodeURIComponent(query)}`, hasAffiliateTag: false },
    { marketplace: 'ES', url: `https://www.amazon.es/s?k=${encodeURIComponent(query)}`, hasAffiliateTag: false },
  ] as MarketplaceSearchLink[];

  // Gate untagged affiliate links to prevent revenue leakage.
  // Only render links that successfully retrieved an affiliate tag from the backend.
  displayLinks = displayLinks.filter((link) => link.hasAffiliateTag);

  if (displayLinks.length === 0) return null;

  return (
    <div className="rounded-2xl border border-border bg-card p-6 max-w-3xl mx-auto">
      <div className="flex items-start gap-3 mb-4">
        <Search className="h-5 w-5 text-primary mt-0.5" />
        <div>
          <h3 className="font-semibold text-foreground">
            {variant === 'partial' 
              ? t('fallback.partialTitle') || 'Some marketplaces could not be searched automatically'
              : t('fallback.title', { query })}
          </h3>
          <p className="text-sm text-muted-foreground">
            {variant === 'partial'
              ? t('fallback.partialDescription') || 'You can manually check these Amazon sites using the links below.'
              : t('fallback.description')}
          </p>
        </div>
      </div>

      <div className="grid sm:grid-cols-2 gap-3">
        {displayLinks.map((link) => (
          <Button
            key={link.marketplace}
            variant="outline"
            asChild
            className="justify-between h-auto py-3"
          >
            <a href={link.url} target="_blank" rel="noopener noreferrer sponsored">
              <span className="flex items-center gap-2">
                <span className="text-lg">{MARKETPLACE_FLAGS[link.marketplace]}</span>
                <span className="text-sm">
                  {t('fallback.searchOn', { marketplace: MARKETPLACE_NAMES[link.marketplace] })}
                </span>
              </span>
              <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" />
            </a>
          </Button>
        ))}
      </div>
    </div>
  );
}
