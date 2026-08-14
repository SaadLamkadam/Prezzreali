import { useState, useEffect, useRef } from 'react';
import { SEOHead } from '@/components/SEOHead';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Shield, Info, AlertCircle, ChevronDown, Loader2 } from 'lucide-react';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SearchBar } from '@/components/SearchBar';
import { CompactOfferCard } from '@/components/CompactOfferCard';
import { ProductAlertSignup } from '@/components/ProductAlertSignup';
import { IngestByUrl } from '@/components/IngestByUrl';
import { DiscoveryExploration } from '@/components/DiscoveryExploration';
import { DiscoveryTransition } from '@/components/DiscoveryTransition';
import { SearchFiltersBar } from '@/components/SearchFilters';
import { SearchSuggestions } from '@/components/SearchSuggestions';
import { CompareLoadingState } from '@/components/compare/CompareLoadingState';
import { HydrationProgressBar } from '@/components/compare/HydrationProgressBar';
import { CacheFreshnessChip } from '@/components/compare/CacheFreshnessChip';
import { CatalogCoverageChip } from '@/components/compare/CatalogCoverageChip';
import { DegradedBanner } from '@/components/compare/DegradedBanner';
import {
  CatalogMatchUnverifiedBlock,
  NoExactMatchAlert,
  NoResultsForAsinBlock,
} from '@/components/compare/CompareEmptyStates';
import { CatalogMatchCard } from '@/components/compare/CatalogMatchCard';
import { deriveCompareSearchState } from '@/lib/compare/deriveCompareSearchState';
import { AmazonSearchFallback } from '@/components/AmazonSearchFallback';
import { CatalogEmptyAmazonFallback } from '@/components/CatalogEmptyAmazonFallback';
import { useProducts } from '@/hooks/useProducts';
import { useFilteredProducts } from '@/hooks/useFilteredProducts';
import { useUrlFilters } from '@/hooks/useUrlFilters';
import { useHydrationTimeout } from '@/hooks/useHydrationTimeout';
import { useCompareSearchPolling } from '@/hooks/useCompareSearchPolling';
import { searchApi } from '@/lib/api';
import type { MarketplaceSearchLink } from '@/lib/api';
import { canonicalizeAmazonInput, isValidAsin } from '@/lib/amazonUrl';
import {
  searchProducts,
  filterRelevantResults,
  getMatchQualityLabel,
  getDimensionMismatchMessage,
  queryHasDimensions,
  extractDimensions,
} from '@/lib/searchScoring';
import { wrapProductsAsResults, type SearchResultLike } from '@/lib/compare/wrapResults';
import { hasMaltaDelivery } from '@/lib/products/helpers';
import { detectMaltaShippingRestriction } from '@/lib/maltaShippingRestrictions';
import { isGenericQuery, extractBrand } from '@/lib/genericQueryDetector';
import { classifyQueryIntent, isTitleCompatibleWithIntent } from '@/lib/queryNormalizer';
import { DiscoveryCandidate } from '@/lib/discoveryEngine';
import { Product } from '@/types/product';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useLocale } from '@/lib/i18n/LocaleContext';
import { cn } from '@/lib/utils';
import { umami } from '@/lib/umami';
import {
  trackDiscoverySearch,
  trackModelSelection,
  trackTransitionStart,
  trackTransitionComplete,
  trackComparisonView,
} from '@/lib/analyticsTracker';
import { logger } from '@/lib/logger';

type SearchResult = SearchResultLike;

type CompareMode = 'default' | 'discovery-exploration' | 'discovery-transition' | 'comparison';

const EMPTY_CATALOG: Product[] = [];

const Compare = () => {
  const { t } = useLocale();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const query = searchParams.get('q') || '';
  useEffect(() => {
    if (query) umami.compare(query);
  }, [query]);
  const { data: catalog = EMPTY_CATALOG } = useProducts({ limit: 100 });
  const [searchRun, setSearchRun] = useState(0);
  const isAsinQuery =
    isValidAsin(query.trim()) || !!canonicalizeAmazonInput(query.trim()).asin;

  const [results, setResults] = useState<SearchResult[]>([]);
  const [relatedResults, setRelatedResults] = useState<SearchResult[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const searchGenRef = useRef(0);
  const [urlWasCleaned, setUrlWasCleaned] = useState(false);
  const [extractedAsin, setExtractedAsin] = useState<string | null>(null);
  const [filters, setFilters] = useUrlFilters();
  const [showMobileFilters, setShowMobileFilters] = useState(false);
  const [fallbackLinks, setFallbackLinks] = useState<MarketplaceSearchLink[] | undefined>(undefined);
  const [catalogMissLogged, setCatalogMissLogged] = useState(false);
  const pendingHydrationCount = results.reduce(
    (count, result) => count + (result.product.prices?.filter((price) => price.needsHydration).length || 0),
    0,
  );

  // Verification budget lives in src/lib/verification/budget.ts — single
  // source of truth for the whole Compare flow's patience.
  const { hydrationTimedOut, searchStartedAt } = useHydrationTimeout(
    query,
    searchRun,
    undefined,
    pendingHydrationCount,
  );

  const liveSearch = useCompareSearchPolling({
    query,
    isAsinQuery,
    hydrationTimedOut,
    marketplaces: filters.marketplaces,
  });
  const marketplaceLoadPending = liveSearch.hydration?.pendingCount ?? 0;
  const marketplaceLoadTotal = liveSearch.hydration?.totalSlots ?? 0;
  const marketplaceLoadComplete = liveSearch.hydration?.hydratedCount ?? 0;
  const isMarketplaceLoading =
    !hydrationTimedOut && (liveSearch.isFetching || marketplaceLoadPending > 0);

  // Discovery flow state
  const [compareMode, setCompareMode] = useState<CompareMode>('default');
  const [selectedModel, setSelectedModel] = useState<DiscoveryCandidate | null>(null);
  const [isTransitioning, setIsTransitioning] = useState(false);

  // Malta shipping restriction — power banks, lithium cells, aerosols, perfumes, etc.
  // Detected from the raw query so we surface the warning *before* the network round-trip
  // and never run a futile "Confirming Malta delivery" loop on items Amazon won't ship.
  const maltaRestriction = detectMaltaShippingRestriction(query);

  // Extract products from results for filtering
  const resultsProducts = results.map(r => r.product);
  const filteredProducts = useFilteredProducts(resultsProducts, filters);

  // Map filtered products back to SearchResults for display
  const filteredResults = filteredProducts.map(product =>
    results.find(r => r.product.asin === product.asin)
  ).filter(Boolean) as SearchResult[];

  const confirmedResults = filteredResults.filter(r => hasMaltaDelivery(r.product));
  const unverifiedResults = filteredResults.filter(r => !hasMaltaDelivery(r.product));

  // G-SEARCH-STALENESS: row is stale when the server flagged it (>24h old)
  // or every price's freshnessScore says the data has expired.
  const isProductStale = (p: Product): boolean =>
    p.stale === true ||
    ((p.prices?.length ?? 0) > 0 && p.prices!.every((pr) => pr.freshnessScore === 'expired'));

  const allVisibleRowsStale =
    filteredResults.length > 0 && filteredResults.every((r) => isProductStale(r.product));

  // Single deterministic decision layer for the page. Every UI piece
  // below — count copy, sort controls, hydration meter, recovery vs
  // no-results — must read from `presentation` so the page never
  // contradicts itself (e.g. "0 matches" while a catalog row is
  // visible, or "Best Deal (Malta Total)" with no Malta totals).
  // See src/lib/compare/deriveCompareSearchState.ts.
  const presentation = deriveCompareSearchState({
    query,
    filteredProducts,
    rawProducts: resultsProducts,
    deliveryFilter: '',
    liveSearch: {
      isLoading: liveSearch.isLoading || isLoading,
      isError: liveSearch.isError,
      mode: liveSearch.data?.mode,
      degraded: liveSearch.data?.degraded,
    },
    // ASIN/URL queries trigger navigate() in the effect above before
    // we ever reach the comparison render path, so this is always false
    // here — kept explicit so the state machine can grow to cover an
    // in-flight redirect later.
    asinRedirecting: false,
  });

  const handleSearch = (newQuery: string, asin?: string, wasCleaned?: boolean) => {
    searchGenRef.current += 1;
    const canonical = canonicalizeAmazonInput(newQuery);
    const targetAsin = asin || canonical.asin || (isValidAsin(newQuery) ? newQuery.toUpperCase() : null);
    if (targetAsin) {
      navigate(`/product/${targetAsin.toLowerCase()}`);
      return;
    }
    // Track search event for analytics
    const genericDetection = isGenericQuery(newQuery);
    trackDiscoverySearch(newQuery, genericDetection.isGeneric);
    umami.search(newQuery);

    // Update q while preserving the user's filter params (sort, delivery, etc.).
    // setSearchParams({ q }) would replace ALL params and silently reset filters
    // — exactly the bug the URL-canonical filter migration is fixing.
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set('q', newQuery);
        return next;
      },
      { replace: true },
    );
    setSearchRun((run) => run + 1);
    setUrlWasCleaned(wasCleaned || false);
    setExtractedAsin(asin || null);

    // Reset only the per-search transient state. Filters intentionally persist
    // across searches — they live in the URL now.
    setResults([]);
    setRelatedResults([]);
    setShowMobileFilters(false);
    setFallbackLinks(undefined);
    setIsLoading(true);

    // Reset discovery state on new search
    setCompareMode('default');
    setSelectedModel(null);
    setIsTransitioning(false);
  };

  const handleModelSelect = (candidate: DiscoveryCandidate) => {
    // Track model selection for analytics
    trackModelSelection(query, candidate.title, candidate.asin);
    trackTransitionStart(candidate.title);

    setSelectedModel(candidate);
    setCompareMode('discovery-transition');
    setIsTransitioning(true);
  };

  const handleTransitionComplete = () => {
    // Track transition completion for analytics
    if (selectedModel) {
      trackTransitionComplete(selectedModel.asin);

      // After transition, show the comparison/resolver view
      setSearchParams({ q: selectedModel.asin });
      setCompareMode('comparison');
    }
  };

  useEffect(() => {
    if (query) {
      // Check if this is a generic query (brand/category search)
      const genericDetection = isGenericQuery(query);

      // Check if query is an Amazon URL or ASIN
      const canonResult = canonicalizeAmazonInput(query);

      if (canonResult.success && canonResult.asin) {
        setExtractedAsin(canonResult.asin);
        setUrlWasCleaned(canonResult.wasCleaned);
        navigate(`/product/${canonResult.asin.toLowerCase()}`, { replace: true });
        return;
      } else if (isValidAsin(query)) {
        setExtractedAsin(query.toUpperCase());
        setUrlWasCleaned(false);
        navigate(`/product/${query.toUpperCase().toLowerCase()}`, { replace: true });
        return;
      } else {
        setExtractedAsin(null);
        setUrlWasCleaned(false);
      }

      // The legacy DiscoveryExploration mode used to intercept generic queries
      // (brand-only, category-only) and try to discover specific models. The
      // new /api/search route handles this directly: catalog → scrape →
      // affiliate-search fallback. Always use the comparison view.
      void genericDetection;
      setCompareMode('comparison');

      // ASIN/URL: look up directly in catalog (instant)
      if (canonResult.asin || isValidAsin(query)) {
        const asin = canonResult.asin || query.toUpperCase();
        const exactMatch = catalog.find((p) => p.asin === asin);
        if (exactMatch) {
          setResults(wrapProductsAsResults(asin, [exactMatch], 100, [asin]));
          setRelatedResults([]);
          setIsLoading(false);
          trackComparisonView(asin, 1);
          return;
        }
        // ASIN not in catalog — try backend to fetch from Amazon
        setIsLoading(true);
        const myGen = searchGenRef.current;
        (async () => {
          try {
            const data = await searchApi.query(asin, undefined, undefined, filters.marketplaces);
            if (searchGenRef.current !== myGen) return;
            if (data?.products && data.products.length > 0) {
              const wrapped = wrapProductsAsResults(asin, data.products, 100, [asin]);
              setResults(wrapped);
              setRelatedResults([]);
              trackComparisonView(asin, wrapped.length);
            } else {
              setResults([]);
              setRelatedResults([]);
            }
            // Capture fallback links if backend returned them
            if (data?.mode === 'amazon-search' && data?.marketplaceLinks) {
              setFallbackLinks(data.marketplaceLinks);
            }
          } catch (error) {
            if (searchGenRef.current !== myGen) return;
            logger.error('Failed to fetch ASIN from backend:', error);
            setResults([]);
            setRelatedResults([]);
          } finally {
            if (searchGenRef.current === myGen) setIsLoading(false);
          }
        })();
        return;
      }

      // Text query: prefer live backend search (catalog → scrape → fallback)
      // The useQuery hook above already kicked off the request.
      const liveProducts = liveSearch.data?.products || [];

      // Loader gate: stay on the skeleton during the very first fetch for THIS query.
      // We only flip to results once the initial network round-trip resolves.
      // (Subsequent polling refetches for hydration won't re-trigger this — they
      // surface as per-card spinners instead, so the user never sees a flicker.)
      if (liveSearch.isLoading && !liveSearch.isError) {
        setIsLoading(true);
        return;
      }

      // Capture fallback links from backend fallback response (mode='amazon-search').
      // When the backend falls through to amazon-search mode, it has checked the
      // catalog and found nothing — so the miss has been logged.
      if (liveSearch.data?.mode === 'amazon-search' && liveSearch.data?.marketplaceLinks) {
        setFallbackLinks(liveSearch.data.marketplaceLinks);
        setCatalogMissLogged(true);
      }

      // Use live results only once they've fully loaded
      if (liveProducts.length > 0) {
        const queryIntent = classifyQueryIntent(query);
        const wrapped = wrapProductsAsResults(query, liveProducts, 80).filter(
          (r) => isTitleCompatibleWithIntent(r.product.canonicalTitle, queryIntent)
        );

        // Sort by Malta delivery first, then keep original order
        wrapped.sort((a, b) => {
          const aHasMalta = hasMaltaDelivery(a.product);
          const bHasMalta = hasMaltaDelivery(b.product);
          if (aHasMalta !== bHasMalta) {
            return aHasMalta ? -1 : 1;
          }
          return 0;
        });

        // Merge — not replace. Hydration polling refetches /search every 2s
        // while there's pending work; if we naively replaced `results` with
        // `wrapped`, every poll would wipe out everything paged in via
        // /expand and the user could never escape page 1. Strategy:
        //   • For ASINs in the new payload, swap in the fresher product object
        //     (hydration progress is in the new payload).
        //   • For ASINs only in the existing list (loaded via /expand),
        //     keep them in place.
        //   • New ASINs that the user hasn't seen yet (rare on a refetch but
        //     normal on first load) get appended.
        setResults((current) => {
          if (current.length === 0) return wrapped;
          const byAsinNew = new Map(wrapped.map((r) => [r.product.asin, r]));
          const seen = new Set<string>();
          const merged: SearchResult[] = [];
          for (const existing of current) {
            const fresh = byAsinNew.get(existing.product.asin);
            merged.push(fresh ?? existing);
            seen.add(existing.product.asin);
          }
          for (const r of wrapped) {
            if (!seen.has(r.product.asin)) merged.push(r);
          }
          return merged;
        });
        setRelatedResults([]);
        setIsLoading(false);

        trackComparisonView(query, wrapped.length);
        return;
      }

      // No live results — fall back to local catalog scoring.
      // Apply intent guard so a TV search doesn't surface phones that
      // share the same brand name.
      const queryIntent = classifyQueryIntent(query);
      const allResults = searchProducts(query, catalog).filter(
        (r) => isTitleCompatibleWithIntent(r.product.canonicalTitle, queryIntent)
      );
      const relevant = filterRelevantResults(allResults, false);
      // Related results: products that are dimensional variants or weak matches.
      // Threshold of 30 ensures at least one strong query token must match
      // (score < 30 = zero real token overlap = completely unrelated product).
      // This prevents LG TVs appearing when searching for AirPods Pro.
      const MIN_RELATED_SCORE = 30;
      const related = allResults.filter(
        (r) => r.searchResult.isRelatedOnly
          && r.searchResult.score >= MIN_RELATED_SCORE
          && r.searchResult.strongMatches.length > 0
      );

      // Sort by Malta delivery availability first, then by search score
      relevant.sort((a, b) => {
        const aHasMalta = hasMaltaDelivery(a.product);
        const bHasMalta = hasMaltaDelivery(b.product);
        if (aHasMalta !== bHasMalta) {
          return aHasMalta ? -1 : 1;
        }
        return b.searchResult.score - a.searchResult.score;
      });

      setResults(relevant);
      setRelatedResults(related);
      setIsLoading(false);
      trackComparisonView(query, relevant.length);
    } else {
      setResults([]);
      setRelatedResults([]);
      setCompareMode('default');
    }
    // liveSearch.data is part of deps so the effect re-runs when the
    // backend resolves and we can swap the spinner for real results.
  }, [query, catalog, filters.marketplaces, liveSearch.data, liveSearch.isLoading, liveSearch.isFetching, liveSearch.isError, navigate]);

  const seoTitle = query
    ? `${query} – Amazon Prices for Malta | PrezzReali`
    : 'Compare Amazon Prices for Malta | PrezzReali';
  const seoCanonical = query
    ? `https://prezzreali.mt/compare?q=${encodeURIComponent(query)}`
    : 'https://prezzreali.mt/compare';
  const seoDescription = query
    ? `Compare ${query} across Amazon DE, IT, FR and ES with delivery costs to Malta. Search results updated live.`
    : 'Compare Amazon DE, IT, FR and ES prices with delivery costs to Malta. Search any product to see live offers across the four EU marketplaces.';

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <SEOHead
        title={seoTitle}
        description={seoDescription}
        canonicalUrl={seoCanonical}
      />
      <Header />

      <main id="main-content" tabIndex={-1} className="flex-1 py-8">
        {/* Transition State - Show spinner during model selection */}
        {compareMode === 'discovery-transition' && selectedModel && (
          <DiscoveryTransition
            model={selectedModel.detected_model || selectedModel.title}
            onComplete={handleTransitionComplete}
          />
        )}

        {/* Exploration State - Show model discovery */}
        {compareMode === 'discovery-exploration' && (
          <div className="container">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-12 mb-12">
              <div className="lg:col-span-1">
                <h2 className="text-3xl font-black text-foreground mb-4" style={{ fontFamily: 'var(--font-display)' }}>
                  {t('compare.discoveryTitle')}
                </h2>
                <p className="text-sm text-muted-foreground mb-6">
                  {t('compare.discoverySubtitle')}
                </p>
              </div>
              <SearchBar
                onSearch={handleSearch}
                initialQuery={query}
                className="lg:col-span-2 max-w-2xl"
                isSubmitting={isLoading || liveSearch.isLoading}
              />
            </div>

            <DiscoveryExploration
              query={query}
              brand={extractBrand(query)}
              onModelSelect={handleModelSelect}
              isLoading={isLoading}
            />
          </div>
        )}

        {/* Comparison State - Show full resolver */}
        {compareMode === 'comparison' && (
          <div className="container">
            {/* Search Bar — compact, full-width, primary action */}
            <div className="mb-5">
              <SearchBar
                onSearch={handleSearch}
                initialQuery={query}
                className="max-w-3xl"
                isSubmitting={isLoading || liveSearch.isLoading}
              />
            </div>

            {/* URL Cleaned Notice */}
            {urlWasCleaned && extractedAsin && (
              <Alert className="mb-6 border-warning/50 bg-warning/5 max-w-3xl">
                <Shield className="h-4 w-4 text-warning" />
                <AlertDescription className="text-warning">
                  {t('compare.urlCleanedNotice')}{' '}
                  {t('compare.comparingAsin')} <code className="px-1 py-0.5 bg-warning/10 rounded font-mono text-sm">{extractedAsin}</code>
                </AlertDescription>
              </Alert>
            )}

            {/* ASIN Detected Notice (for clean URLs) */}
            {!urlWasCleaned && extractedAsin && (
              <div className="mb-6 text-sm text-muted-foreground max-w-3xl">
                {t('compare.comparingAsin')} <code className="px-1 py-0.5 bg-muted rounded font-mono">{extractedAsin}</code>
              </div>
            )}

            {/* Malta shipping restriction notice — shown up-front for known
                undeliverable categories (power banks, lithium cells, aerosols, etc.). */}
            {maltaRestriction && (
              <Alert className="mb-6 border-warning/50 bg-warning/5 max-w-3xl">
                <AlertCircle className="h-4 w-4 text-warning" />
                <AlertDescription className="text-warning">
                  <strong>{maltaRestriction.label} don't ship to Malta from Amazon EU.</strong>
                  <br />
                  <span className="text-foreground/80">{maltaRestriction.reason}</span>
                  <br />
                  <span className="text-foreground/80">{maltaRestriction.suggestion}</span>
                </AlertDescription>
              </Alert>
            )}

            {/* Degraded banner — live scrape failed, serving stale cache. */}
            {liveSearch.data?.degraded && (
              <DegradedBanner
                cacheAgeSeconds={liveSearch.data.cacheAgeSeconds}
                className="mb-3 max-w-3xl"
              />
            )}

            <div className="flex flex-col sm:flex-row gap-3 mb-4">
              {(liveSearch.data?.mode === 'scraped-cached' || liveSearch.data?.mode === 'catalog') && (
                <CacheFreshnessChip
                  mode={liveSearch.data.mode}
                  cachedAt={liveSearch.data.mode === 'scraped-cached' ? liveSearch.data.cachedAt : undefined}
                  cacheAgeSeconds={liveSearch.data.mode === 'scraped-cached' ? liveSearch.data.cacheAgeSeconds : undefined}
                  refreshing={liveSearch.isFetching && !liveSearch.isLoading}
                />
              )}

            </div>

            {/* Results with Filters — single crossfade container prevents skeleton/results
                layout fighting during unmount+mount. key forces a single fade unit. */}
            <div
              key={isLoading ? 'loading' : 'results'}
              style={{ animation: 'fade-in 180ms ease-out both' }}
            >
            {isLoading ? (
              <CompareLoadingState
                query={query}
                hydratedCount={liveSearch.hydration?.hydratedCount}
                totalSlots={liveSearch.hydration?.totalSlots}
                pendingCount={liveSearch.hydration?.pendingCount}
              />
            ) : query ? (
              <div>
                {/* Mobile Sort + Filter — sort is the most-used control on mobile,
                    so it gets one tap. The full filter panel stays behind a toggle. */}
                <div className="lg:hidden mb-4 flex gap-2">
                  {presentation.shouldShowSortControls && (() => {
                    const MOBILE_SORT_OPTIONS = [
                      { value: 'price_asc' as const, label: 'Lowest price' },
                      { value: 'malta_first' as const, label: 'Malta confirmed' },
                      { value: 'newest' as const, label: 'Newest' },
                    ] as const;
                    return (
                      <div className="flex gap-2 overflow-x-auto pb-1 flex-1">
                        {MOBILE_SORT_OPTIONS.map(opt => (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => setFilters({ ...filters, sort: opt.value === 'price_asc' ? 'lowest-item-price' : opt.value })}
                            className={cn(
                              "shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                              (opt.value === 'price_asc' ? filters.sort === 'lowest-item-price' : filters.sort === opt.value)
                                ? "border-primary bg-primary/10 text-primary"
                                : "border-border text-muted-foreground hover:border-primary/40"
                            )}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    );
                  })()}
                  <Button
                    variant="outline"
                    onClick={() => setShowMobileFilters(!showMobileFilters)}
                    className="shrink-0 flex items-center gap-2"
                    aria-expanded={showMobileFilters}
                  >
                    <span>{t('compare.mobileFiltersToggle')}</span>
                    <ChevronDown
                      className={`h-4 w-4 transition-transform ${showMobileFilters ? 'rotate-180' : ''}`}
                    />
                  </Button>
                </div>

                {/* Mobile Filters Panel */}
                {showMobileFilters && (
                  <div className="lg:hidden mb-6">
                    <SearchFiltersBar
                      filters={filters}
                      onChange={setFilters}
                    />
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-4 gap-4 lg:gap-8">
                  {/* Desktop Filters Sidebar */}
                  <div className="hidden lg:block lg:col-span-1">
                    <SearchFiltersBar
                      filters={filters}
                      onChange={setFilters}
                    />
                  </div>

                  {/* Results Content */}
                  <div className="col-span-1 lg:col-span-3 space-y-6 lg:space-y-8">
                    <div className="space-y-2 lg:space-y-0 lg:flex lg:items-center lg:justify-between">
                      <p className="text-sm font-medium text-muted-foreground break-words">
                        {extractedAsin
                          ? t('compare.resultsForAsin', { asin: extractedAsin })
                          : t('compare.resultsForQuery', { query })}
                      </p>
                      <p className="text-sm text-muted-foreground lg:text-right inline-flex items-center gap-2">
                        {isMarketplaceLoading ? (
                          <>
                            <Loader2 className="h-3 w-3 animate-spin text-primary" />
                            <span>
                              {marketplaceLoadTotal > 0
                                ? `Loading marketplace prices · ${marketplaceLoadComplete}/${marketplaceLoadTotal}`
                                : t('compare.searchLoading', { query })}
                            </span>
                          </>
                        ) : presentation.resultCountKey === null ? null : (
                          <span>
                            {t(`compare.${presentation.resultCountKey}`, { count: presentation.resultCountValue })}
                            {relatedResults.length > 0 && t('compare.relatedSuffix', { count: relatedResults.length })}
                            {/* "prices checked" only when at least one row has
                                verified Malta delivery — never on a pure
                                catalog-unverified page. */}
                            {presentation.state === 'VERIFIED_RESULTS' && (
                              <span className="ml-1 text-foreground/60">· {t('compare.complete')}</span>
                            )}
                            {presentation.stale && (
                              <span className="ml-1 text-warning">{t('compare.staleSuffix')}</span>
                            )}
                            {filters.freeShippingOnly && (() => {
                              // When the free-shipping filter is on, surface
                              // how many results are *still hydrating*. They
                              // may turn out to be free too — without the
                              // notice, the user thinks the filter found
                              // little when really we're mid-verification.
                              const pendingFreeCount = results.filter((r) =>
                                r.product.prices?.some(
                                  (p) =>
                                    p.needsHydration &&
                                    (p.availabilityStatus === 'available' || p.availabilityStatus === 'restricted')
                                )
                              ).length;
                              if (pendingFreeCount === 0) return null;
                              return (
                                <span className="ml-2 text-warning">
                                  · {t('filters.freeShippingPending', { n: String(pendingFreeCount) })}
                                </span>
                              );
                            })()}
                          </span>
                        )}
                      </p>
                    </div>

                    {liveSearch.data?.marketplaceLinks && filteredResults.length > 0 && (
                      <div className="mb-6">
                        <AmazonSearchFallback
                          query={query}
                          marketplaceLinks={liveSearch.data.marketplaceLinks}
                          variant="partial"
                        />
                      </div>
                    )}

                    {!isLoading && compareMode === 'comparison' && !hydrationTimedOut && (
                      <HydrationProgressBar
                        hydratedCount={liveSearch.hydration?.hydratedCount ?? 0}
                        totalSlots={liveSearch.hydration?.totalSlots ?? 0}
                        pendingCount={liveSearch.hydration?.pendingCount ?? 0}
                        connected={liveSearch.hydration?.connected ?? false}
                      />
                    )}

                    {/* G-SEARCH-STALENESS: top-of-results banner when every
                        visible row is stale/expired. Re-keyed by searchRun so
                        a new search dismisses and re-animates it. */}
                    {allVisibleRowsStale && (
                      <div
                        key={`stale-banner-${searchRun}`}
                        role="status"
                        data-testid="stale-results-banner"
                        className="mb-4 flex items-start gap-2 rounded-md border border-warning/40 bg-warning/5 px-3 py-2 text-sm text-warning"
                        style={{
                          animation: 'fade-in var(--motion-slow) var(--motion-ease-out) both',
                        }}
                      >
                        <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
                        <span>{t('compare.staleBanner')}</span>
                      </div>
                    )}

                  {/* No exact results message + Alert signup */}
                  {results.length === 0 && relatedResults.length > 0 && queryHasDimensions(query) && (
                    <NoExactMatchAlert query={query} />
                  )}

                  {/* Catalog matches exist but the Malta-only delivery filter
                      hid them all. The state machine arbitrates this so we
                      can't render both the recovery state and the generic
                      no-results state on the same page. */}
                  {presentation.shouldShowCatalogRecovery && (
                    <CatalogMatchUnverifiedBlock
                      hiddenCount={results.length}
                      onShowCatalog={() => setFilters({ ...filters })}
                      stale={presentation.stale}
                    />
                  )}

                  {/* No results at all — direct marketplace links + URL ingest */}
                  {presentation.shouldShowGenericNoResults && relatedResults.length === 0 && !extractedAsin && (
                    <>
                      <CatalogCoverageChip status={catalogMissLogged ? 'not-indexed' : 'unknown'} className="mb-2" />
                      <CatalogEmptyAmazonFallback query={query} onSearch={handleSearch} />
                    </>
                  )}

                  {/* No results AND user pasted an ASIN/URL — offer multiple options */}
                  {results.length === 0 && relatedResults.length === 0 && extractedAsin && (
                    <NoResultsForAsinBlock
                      query={query}
                      asin={extractedAsin}
                      fallbackLinks={fallbackLinks}
                    />
                  )}

                  {/* Priced results. NOTE: `confirmedResults` is a legacy name —
                      in V1 it means "has a usable base price", NOT confirmed Malta
                      delivery (which we never claim). Header must stay truthful. */}
                  {confirmedResults.length > 0 && (
                    <h2 className="text-sm font-semibold text-muted-foreground mb-2">
                      Prices across Amazon DE · IT · FR · ES
                    </h2>
                  )}
                  <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
                    {confirmedResults.map(({ product, searchResult }, index) => {
                      const rowStale = isProductStale(product);
                      return (
                        <div
                          key={product.asin}
                          className="relative"
                          style={{ animationDelay: `${Math.min(index * 35, 200)}ms` }}
                        >
                          {searchResult.matchQuality === 'partial' && (
                            <div className="mb-1">
                              <Badge variant="secondary" className="text-xs">
                                {t('compare.partialMatch')}
                              </Badge>
                            </div>
                          )}
                          <CompactOfferCard product={product} />
                          {rowStale && (
                            <CacheFreshnessChip
                              mode="stale"
                              className="mt-2"
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Unverified catalog results — delivery to Malta not yet confirmed */}
                  {unverifiedResults.length > 0 && (
                    <div className="mt-8 pt-6 border-t border-border/30 border-l-2 border-dashed border-border/40 pl-4">
                      <div className="flex items-center gap-2 mb-3">
                        <h2 className="text-sm font-semibold text-muted-foreground">
                          Also in our catalog — price updating
                        </h2>
                      </div>
                      <div className="grid grid-cols-1 min-[480px]:grid-cols-2 xl:grid-cols-3 gap-4 lg:gap-5">
                        {unverifiedResults.map(({ product }) => (
                          <CatalogMatchCard key={product.asin} product={product} stale={presentation.stale} />
                        ))}
                      </div>
                    </div>
                  )}

                  {/* End-of-list indicator — only when search is finished AND there are results */}
                  {!liveSearch.isFetching && !isLoading && filteredResults.length > 0 && (
                    <div className="pt-8 text-center">
                      <hr className="hairline-soft mb-4 max-w-xs mx-auto" />
                      <p className="text-sm text-muted-foreground">{t('compare.noMore')}</p>
                    </div>
                  )}

                  {/* Related Results Section (different variants) */}
                  {relatedResults.length > 0 && (
                    <div className="mt-12">
                      <div className="flex items-center gap-2 mb-4">
                        <Info className="h-4 w-4 text-muted-foreground" />
                        <h2 className="text-lg font-medium text-muted-foreground">
                          {results.length === 0 ? t('compare.relatedEmpty') : t('compare.relatedTitle')}
                        </h2>
                        <span className="text-sm text-muted-foreground">
                          {results.length === 0
                            ? t('compare.relatedSubtitleEmpty')
                            : t('compare.relatedSubtitleResults')}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 opacity-75">
                        {relatedResults.map(({ product, searchResult }) => {
                          const mismatchMsg = getDimensionMismatchMessage(searchResult);
                          const label = mismatchMsg || getMatchQualityLabel(searchResult) || 'Related';

                          return (
                            <div key={product.asin} className="relative">
                              <Badge variant="outline" className="absolute -top-2 left-2 z-10 bg-background text-xs">
                                {label}
                              </Badge>
                              <CompactOfferCard product={product} />
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </div>
              </div>
            ) : (
              <div className="text-center py-20">
                <p className="text-lg text-muted-foreground">
                  {t('compare.emptyState')}
                </p>
              </div>
            )}
            </div>
          </div>
        )}

        {/* Default State - Empty */}
        {compareMode === 'default' && (
          <div className="container py-10 lg:py-16">
            <div className="max-w-3xl">
              <SearchBar onSearch={handleSearch} initialQuery={query} className="w-full" isSubmitting={isLoading || liveSearch.isLoading} />
              <SearchSuggestions className="mt-6" count={6} />
            </div>
            <p className="mt-12 text-sm text-muted-foreground max-w-md">
              {t('compare.emptyState')}
            </p>
          </div>
        )}
      </main>

      <Footer compact />
    </div>
  );
};

export default Compare;
