import { AlertCircle, PackageSearch, Search } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { AmazonSearchFallback } from '@/components/AmazonSearchFallback';
import { Button } from '@/components/ui/button';
import { IngestByUrl } from '@/components/IngestByUrl';
import { ProductAlertSignup } from '@/components/ProductAlertSignup';
import { extractDimensions } from '@/lib/searchScoring';
import { isGenericQuery } from '@/lib/genericQueryDetector';
import { useLocale } from '@/lib/i18n/LocaleContext';
import type { MarketplaceSearchLink } from '@/lib/api';

/**
 * "No exact match but we found related products" view — used when the
 * query has dimensions (storage, colour, …) but nothing satisfies them.
 */
export function NoExactMatchAlert({ query }: { query: string }) {
  const { t } = useLocale();
  return (
    <div className="space-y-6 animate-empty-state-enter">
      <Alert className="border-warning/50 bg-warning/5">
        <AlertCircle className="h-4 w-4 text-warning" />
        <AlertDescription className="text-warning">
          <strong>{t('compare.noExactMatch', { query })}</strong>
          <br />
          {t('compare.noExactMatchDesc')}
        </AlertDescription>
      </Alert>
      <ProductAlertSignup
        searchQuery={query}
        queryDimensions={extractDimensions(query) as Record<string, unknown>}
        productTitle={query}
      />
    </div>
  );
}

interface NoResultsBlockProps {
  query: string;
  fallbackLinks?: MarketplaceSearchLink[];
  /** True when the backend confirmed the catalog was checked and found nothing. */
  catalogMissLogged?: boolean;
}

/**
 * Free-text query with zero matches — surface an honest explanation of why,
 * the Amazon search fallback, the URL-ingest form, and (for specific queries)
 * a price-alert signup.
 *
 * "No results" means the product is not yet in the catalog, not that it is
 * unavailable on Amazon EU. We surface this distinction explicitly so users
 * understand what to do next.
 */
export function NoResultsBlock({ query, fallbackLinks, catalogMissLogged }: NoResultsBlockProps) {
  const { t } = useLocale();
  return (
    <div className="space-y-6 animate-empty-state-enter">
      <Alert className="border-border/50 bg-muted/30">
        <Search className="h-4 w-4 text-muted-foreground" />
        <AlertDescription className="text-muted-foreground">
          <strong>{t('compare.notInCatalogYet')}</strong>
          {' '}
          {t('compare.notInCatalogDesc')}
          {catalogMissLogged && (
            <span className="block mt-1 text-xs opacity-70">
              {t('compare.catalogMissLogged')}
            </span>
          )}
        </AlertDescription>
      </Alert>
      <AmazonSearchFallback query={query} marketplaceLinks={fallbackLinks} />
      <IngestByUrl initialQuery={query} />
      {query.length >= 5 && /[a-z]/i.test(query) && !isGenericQuery(query).isGeneric && (
        <ProductAlertSignup
          searchQuery={query}
          queryDimensions={extractDimensions(query) as Record<string, unknown>}
          productTitle={query}
        />
      )}
    </div>
  );
}

interface CatalogMatchUnverifiedBlockProps {
  hiddenCount: number;
  onShowCatalog: () => void;
  /** True when the underlying search payload is stale/degraded. */
  stale?: boolean;
}

/**
 * Recovery state for the contradiction "search shows a catalog match but
 * results say 0 matches". Triggered when raw results exist but the current
 * Malta-only delivery filter strips every row because no marketplace has
 * verified shipping yet (e.g. seed catalog, fresh ingest, hydration in
 * flight).
 *
 * Truth contract: this surface is for catalog matches with UNVERIFIED
 * delivery. It must never imply confirmed delivery, free shipping, or a
 * delivered total. It only confirms the product exists in the catalog and
 * lets the user opt into seeing it.
 */
export function CatalogMatchUnverifiedBlock({
  hiddenCount,
  onShowCatalog,
  stale = false,
}: CatalogMatchUnverifiedBlockProps) {
  const { t } = useLocale();
  return (
    <div
      className="space-y-4 animate-empty-state-enter rounded-lg border border-border/60 bg-muted/20 p-5"
      data-testid="catalog-match-unverified"
    >
      <div className="flex items-start gap-3">
        <PackageSearch className="h-5 w-5 mt-0.5 text-muted-foreground shrink-0" aria-hidden="true" />
        <div className="space-y-1">
          <h3 className="text-base font-semibold text-foreground">
            {t('compare.catalogMatchUnverifiedTitle')}
          </h3>
          <p className="text-sm text-muted-foreground">
            {t('compare.catalogMatchUnverifiedDesc')}
          </p>
          <p className="text-xs text-muted-foreground/80">
            {t('compare.catalogMatchUnverifiedNote')}
          </p>
          {stale && (
            <p
              className="text-xs text-warning"
              data-testid="catalog-match-unverified-stale-note"
            >
              {t('compare.catalogMatchUnverifiedStaleNote')}
            </p>
          )}
        </div>
      </div>
      <Button
        type="button"
        variant="default"
        size="sm"
        onClick={onShowCatalog}
        data-testid="catalog-match-unverified-action"
      >
        {t('compare.catalogMatchUnverifiedAction')}
        {hiddenCount > 0 && (
          <span className="ml-1 opacity-80">({hiddenCount})</span>
        )}
      </Button>
    </div>
  );
}

interface NoResultsForAsinBlockProps {
  query: string;
  asin: string;
  fallbackLinks?: MarketplaceSearchLink[];
}

/** ASIN/URL probe with zero matches — explain + ingest + fallback. */
export function NoResultsForAsinBlock({ query, asin, fallbackLinks }: NoResultsForAsinBlockProps) {
  const { t } = useLocale();
  return (
    <div className="space-y-6 animate-empty-state-enter">
      <div className="text-center py-8 bg-muted/30 rounded-lg">
        <p className="text-lg text-muted-foreground mb-2">
          {t('compare.asinNotInCatalog', { asin })}
        </p>
        <p className="text-sm text-muted-foreground">
          {t('compare.asinNotFoundSubtitle')}
        </p>
      </div>
      <IngestByUrl initialQuery={query} />
      <AmazonSearchFallback query={asin} marketplaceLinks={fallbackLinks} />
    </div>
  );
}
