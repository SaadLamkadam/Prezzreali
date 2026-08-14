import { useMemo, useState, useEffect } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  ExternalLink,
  Loader2,
  RefreshCw,
  Truck,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { ShareButton } from '@/components/ShareButton';
import { AvailabilityIndicator } from '@/components/AvailabilityIndicator';
import { RowFlash } from '@/components/RowFlash';
import { StaleClickGate } from '@/components/StaleClickGate';
import { umami } from '@/lib/umami';
import { PriceSparkline } from '@/components/PriceSparkline';
import {
  Product,
  Marketplace,
  MarketplacePrice,
  MARKETPLACE_FLAGS,
  MARKETPLACE_NAMES,
} from '@/types/product';
import {
  findCheapestAvailable,
  findCheapestPending,
  findPriceSpread,
  formatPrice,
  getStatusCategory,
  shouldShowBasePrice,
  canHaveAffiliateLink,
} from '@/lib/products/helpers';
import { getProductPath } from '@/lib/seo';
import { generateBatchAffiliateUrls } from '@/lib/affiliateApi';
import { productsApi } from '@/lib/api/products';
import { useLocale } from '@/lib/i18n/LocaleContext';
import { cn } from '@/lib/utils';
import { logger } from '@/lib/logger';
import { toast } from '@/hooks/use-toast';

const MARKETPLACE_DOMAINS: Record<string, string> = { DE: 'de', IT: 'it', FR: 'fr', ES: 'es' };

const LOCALE_BCP47: Record<string, string> = {
  en: 'en-GB', it: 'it-IT', mt: 'mt-MT', es: 'es-ES', fr: 'fr-FR', de: 'de-DE',
};
const TRACKED_MARKETPLACES: Marketplace[] = ['DE', 'IT', 'FR', 'ES'];

// Amazon.de/fr/it/es return delivery estimates in their local language.
// We only surface them when they look like English (contain a month name or digit+day pattern).
// Everything else falls back to the translated default.
const EN_DELIVERY_RE = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|\d+\s*day|\d+\s*–\s*\d+)/i;
function normalizeDeliveryEstimate(estimate: string | null): string | null {
  if (!estimate) return null;
  return EN_DELIVERY_RE.test(estimate) ? estimate : null;
}

function isConfirmedPurchasable(price: MarketplacePrice) {
  return canHaveAffiliateLink(price);
}

function canOpenOnAmazon(price: MarketplacePrice) {
  return price.availabilityStatus !== 'not_sold_here';
}

interface ProductCardProps {
  product: Product;
  variant?: 'deal' | 'compare';
  verificationTimedOut?: boolean;
  cacheAgeSeconds?: number;
  isBiggestSavings?: boolean;
}

export function ProductCard({
  product,
  variant = 'compare',
  verificationTimedOut = false,
  cacheAgeSeconds,
  isBiggestSavings = false,
}: ProductCardProps) {
  const { t, locale } = useLocale();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const localeBcp47 = LOCALE_BCP47[locale] || 'en-GB';

  // State for compare variant
  const [affiliateUrls, setAffiliateUrls] = useState<Record<string, { redirectUrl: string; hasAffiliate: boolean; clickId: string }>>({});
  const [urlsLoading, setUrlsLoading] = useState(true);
  const [rechecking, setRechecking] = useState<Partial<Record<Marketplace, boolean>>>({});
  const [clickedMarket, setClickedMarket] = useState<Marketplace | null>(null);

  const productPath = getProductPath(product.asin, product.canonicalTitle);
  const best = findCheapestAvailable(product.prices);
  const bestLowConfidence = best?.confidenceBand === 'low';
  const bestMediumConfidence = best?.confidenceBand === 'medium';
  const cheapestPending = !best ? findCheapestPending(product.prices) : null;
  const spread = variant === 'deal' ? findPriceSpread(product.prices.filter((p) => isConfirmedPurchasable(p))) : null;

  useEffect(() => {
    if (variant !== 'compare') return;
    
    async function fetchAffiliateUrls() {
      const amazonMarketplaces = product.prices
        .filter((p) => canOpenOnAmazon(p))
        .map((p) => p.marketplace);

      if (amazonMarketplaces.length === 0) {
        setUrlsLoading(false);
        return;
      }

      const seenByMarketplace: Record<string, { basePrice: number | null; shippingPrice: number | null; totalPrice: number | null; currency: string }> = {};
      for (const p of product.prices) {
        if (canOpenOnAmazon(p)) {
          seenByMarketplace[p.marketplace] = {
            basePrice: p.basePrice,
            shippingPrice: p.shippingPrice,
            totalPrice: p.totalPrice,
            currency: p.currency,
          };
        }
      }

      try {
        const urls = await generateBatchAffiliateUrls(product.asin, amazonMarketplaces, {
          cacheAgeSeconds,
          seenByMarketplace,
        });
        setAffiliateUrls(urls);
      } catch (error) {
        logger.error('Error fetching affiliate URLs:', error);
      } finally {
        setUrlsLoading(false);
      }
    }

    fetchAffiliateUrls();
  }, [product.asin, product.prices, cacheAgeSeconds, variant]);

  const recheckableMarketplaces = product.prices
    .filter((price) => canOpenOnAmazon(price))
    .map((price) => price.marketplace);
  const isAnyRechecking = Object.values(rechecking).some(Boolean);

  const handleRecheckMarketplaces = async (marketplaces: Marketplace[]) => {
    const targets = [...new Set(marketplaces)].filter((marketplace) => !rechecking[marketplace]);
    if (targets.length === 0) return;

    setRechecking((current) => ({
      ...current,
      ...Object.fromEntries(targets.map((marketplace) => [marketplace, true])),
    }));

    try {
      await Promise.all(targets.flatMap((marketplace) => [
        productsApi.rehydrate(product.asin, { marketplace, mode: 'auto', force: true, reason: 'user_price_mismatch_recheck' }),
        productsApi.rehydrate(product.asin, { marketplace, mode: 'offers', force: true, reason: 'user_price_mismatch_recheck_offers' }),
      ]));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['product', product.asin] }),
        queryClient.invalidateQueries({ queryKey: ['products'] }),
        // Invalidate the live-search query so the compare page refetches and
        // sees needsHydration:true for this price, which restarts the poll loop.
        queryClient.invalidateQueries({ queryKey: ['live-search'] }),
      ]);
      toast({
        description: targets.length === 1
          ? `Rechecking ${MARKETPLACE_NAMES[targets[0]]} on Amazon...`
          : `Rechecking ${targets.length} Amazon marketplaces...`,
      });

      // Poll for completion. Without this loop the row stays at needsHydration:true
      // forever on pages (like /product/:slug) that don't run the live-search poll —
      // the worker finishes, but the UI never refetches. Up to 30s, every 2s.
      const deadline = Date.now() + 30_000;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 2000));
        await queryClient.invalidateQueries({ queryKey: ['product', product.asin] });
        const fresh = queryClient.getQueryData<typeof product>(['product', product.asin]);
        const stillPending = targets.some((marketplace) => (
          fresh?.prices?.find((p) => p.marketplace === marketplace)?.needsHydration
        ));
        if (!stillPending) break;
      }
      toast({
        description: targets.length === 1
          ? `${MARKETPLACE_NAMES[targets[0]]} recheck complete.`
          : 'Marketplace recheck complete.',
      });
    } catch (error) {
      logger.error('Marketplace recheck failed:', error);
      toast({ variant: 'destructive', description: 'Could not recheck Amazon marketplaces. Try again in a moment.' });
    } finally {
      setRechecking((current) => ({
        ...current,
        ...Object.fromEntries(targets.map((marketplace) => [marketplace, false])),
      }));
    }
  };

  const handleRecheckAll = () => handleRecheckMarketplaces(recheckableMarketplaces);

  const visiblePrices = product.prices.filter((p) => p.basePrice !== null || p.needsHydration !== true);
  const pendingMarkets: Marketplace[] = verificationTimedOut
    ? []
    : product.prices.filter((p) => p.basePrice === null && p.needsHydration === true).map((p) => p.marketplace);

  const sortedPrices = [...visiblePrices].sort((a, b) => {
    const statusOrder = { available: 0, restricted: 1, pending_hydration: 2, no_malta_shipping: 3, hard_unavailable: 4, not_sold_here: 5 };
    const statusDiff = statusOrder[a.availabilityStatus] - statusOrder[b.availabilityStatus];
    if (statusDiff !== 0) return statusDiff;
    if (a.totalPrice === null) return 1;
    if (b.totalPrice === null) return -1;
    return a.totalPrice - b.totalPrice;
  });

  const purchasableCount = visiblePrices.filter((p) => isConfirmedPurchasable(p)).length;
  const timedOutMarkets: Marketplace[] = verificationTimedOut
    ? product.prices.filter((p) => p.basePrice === null && p.needsHydration === true).map((p) => p.marketplace)
    : [];
  const seenMarketplaces = new Set(product.prices.map((p) => p.marketplace));
  const missingMarkets = TRACKED_MARKETPLACES.filter((mp) => !seenMarketplaces.has(mp));

  return (
    <article className="group relative flex h-full flex-col overflow-hidden rounded-lg border border-border/70 bg-card shadow-sm transition-colors hover:border-primary/40 animate-card-enter">
      {/* Condition Badge */}
      {product.condition && product.condition !== 'new' && (
        <span
          className="absolute left-3 top-3 z-10 inline-flex items-center rounded-sm border border-dashed border-warning/50 bg-card/80 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-warning"
          title={`${t('filters.condition')}: ${t(`condition.${product.condition === 'open-box' ? 'openBox' : product.condition}`)}`}
        >
          {t(`condition.${product.condition === 'open-box' ? 'openBox' : product.condition}`)}
        </span>
      )}

      {/* Image */}
      <Link to={productPath} className="relative block shrink-0 aspect-square border-b border-border/50 bg-background p-2 focus:outline-none focus:ring-2 focus:ring-primary/40" aria-label={product.canonicalTitle}>
        <img
          src={product.canonicalImage}
          alt={product.canonicalTitle}
          loading="lazy"
          className="h-full w-full object-contain"
        />
      </Link>

      {/* Content */}
      <div className="flex flex-1 flex-col px-3 py-2">
        <Link to={productPath} className="focus:outline-none focus:ring-2 focus:ring-primary/40 rounded-sm">
          <h3 className="text-sm font-semibold leading-snug text-foreground line-clamp-2" title={product.canonicalTitle}>
            {product.canonicalTitle}
          </h3>
        </Link>

        {variant === 'deal' ? (
          /* Deal Variant: Emphasis on single best price */
          <div className="mt-2 flex flex-1 flex-col">
            {best && bestLowConfidence ? (
              <div className="rounded-sm border border-dashed border-border bg-card/40 p-2 text-sm text-muted-foreground">
                Price not confidently verified — open Amazon to confirm.
              </div>
            ) : best ? (
              <div className="grid grid-cols-[1fr_auto] items-end gap-3">
                <div className="min-w-0">
                  <div className="mb-1 text-xs font-medium uppercase text-muted-foreground">{t('deals.priceLabel')}</div>
                  <div className="text-xl font-bold leading-none text-success">
                    {formatPrice(best.totalPrice, best.currency, localeBcp47)}
                  </div>
                  {bestMediumConfidence && (
                    <Badge variant="estimated" className="mt-1 text-[10px]">
                      Estimated
                    </Badge>
                  )}
                </div>
                <div className="text-right shrink-0">
                  <div className="mb-1 text-xs font-medium uppercase text-muted-foreground">{t('deals.fromLabel')}</div>
                  <div className="inline-flex items-center gap-1.5 text-sm font-semibold text-foreground">
                    <span className="text-lg leading-none">{MARKETPLACE_FLAGS[best.marketplace]}</span>
                    <span>{MARKETPLACE_NAMES[best.marketplace]}</span>
                  </div>
                </div>
              </div>
            ) : (
              <div className="py-4 text-center text-muted-foreground">{t('card.unavailable')}</div>
            )}

            {best && (
              <div className="mt-1.5 space-y-1 border-t border-border/70 pt-1.5 text-sm text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-3.5 w-3.5 text-success" />
                  {purchasableCount === 1 ? t('deals.marketplaceOne') : t('deals.marketplaceMany', { count: purchasableCount })}
                </span>
              </div>
            )}

            <div className="mt-2 grid grid-cols-1 gap-1.5 pt-2 xl:grid-cols-[1fr_auto]">
              <Button variant="outline" size="sm" className="w-full min-w-0" onClick={() => navigate(productPath)}>
                {t('deals.compareN', { count: product.prices.length })}
              </Button>
              {best?.affiliateUrl && !bestLowConfidence && (
                <Button size="sm" variant="success" asChild className="w-full gap-1.5 xl:w-auto">
                  <a href={best.affiliateUrl} target="_blank" rel="noopener noreferrer" onClick={() => umami.amazonClick(best.marketplace, product.asin)}>
                    {t('deals.viewOnAmazon')}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </Button>
              )}
            </div>
          </div>
        ) : (
          /* Compare Variant: Stacked rows of all marketplaces */
          <div className="mt-2 flex flex-1 flex-col">
            <div className="flex items-baseline justify-between gap-2 mb-1.5">
              {best && bestLowConfidence ? (
                <span className="text-sm font-medium text-muted-foreground">
                  Price not confidently verified
                </span>
              ) : best ? (
                <span className="text-lg sm:text-xl font-bold text-foreground">{formatPrice(best.totalPrice, best.currency, localeBcp47)}</span>
              ) : cheapestPending ? (
                <span className="text-lg sm:text-xl font-semibold text-foreground/80 inline-flex items-baseline gap-1.5">
                  <span className="text-xs uppercase tracking-wide text-muted-foreground font-normal">{t('card.fromPrefix')}</span>
                  {formatPrice(cheapestPending.basePrice, cheapestPending.currency, localeBcp47)}
                </span>
              ) : (
                <span className="text-lg text-muted-foreground">—</span>
              )}
              <span className="text-xs font-medium uppercase text-muted-foreground tracking-wide">
                {visiblePrices.length > 0
                  ? `${purchasableCount}/${visiblePrices.length} ${t('card.markets')}`
                  : `${product.prices.length || 4} ${t('card.markets')}`}
              </span>
            </div>

            <div className="space-y-1.5">
              {sortedPrices.map((price) => {
                const isCheapest = best && price.marketplace === best.marketplace && isConfirmedPurchasable(price);
                const statusCategory = getStatusCategory(price.availabilityStatus);
                const canBuy = isConfirmedPurchasable(price);
                const showPrice = shouldShowBasePrice(price);
                const affiliateUrl = affiliateUrls[price.marketplace]?.redirectUrl;
                const isDisabled = statusCategory !== 'purchasable';
                const isRechecking = !!rechecking[price.marketplace];
                const isPending = price.needsHydration && !verificationTimedOut;
                const showAmazonCta = !!affiliateUrl && (canOpenOnAmazon(price) || isRechecking);
                const confidenceLow = canBuy && price.confidenceBand === 'low' && !price.needsReverification;
                const confidenceMedium = canBuy && price.confidenceBand === 'medium' && !confidenceLow && !price.needsReverification;

                return (
                  <RowFlash key={price.marketplace} confirmed={canBuy}>
                    <div className={cn(
                      'rounded-sm p-2 transition-colors',
                      // Confirmed Malta delivery: solid white surface, success border (receipt stamp feel)
                      canBuy && !isCheapest && 'border border-success/30 bg-card',
                      // Cheapest confirmed: stronger success accent
                      isCheapest && 'border border-success/50 bg-success/5',
                      // Estimated/uncertain/checkout-only: hairline dashed border, muted surface
                      !canBuy && !isDisabled && 'border border-dashed border-border bg-card/40',
                      // Hard unavailable etc: faded
                      isDisabled && 'border border-border/40 bg-card/30 opacity-60',
                    )}>
                      <div className="flex items-start justify-between gap-2 mb-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className={cn('text-xl', isDisabled && 'grayscale')} aria-hidden="true">{MARKETPLACE_FLAGS[price.marketplace]}</span>
                          <span className={cn('font-medium text-sm truncate', isDisabled ? 'text-muted-foreground' : 'text-foreground')}>{MARKETPLACE_NAMES[price.marketplace]}</span>
                          {confidenceMedium && (
                            <Badge variant="estimated" className="shrink-0 text-[10px] px-1.5 py-0.5">
                              Estimated
                            </Badge>
                          )}
                        </div>
                        <AvailabilityIndicator status={price.availabilityStatus} rawText={price.rawAvailabilityText} needsHydration={price.needsHydration} className="text-[10px] px-1.5 py-0.5" />
                      </div>

                      <div className="mb-2 text-xs">
                        <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{t('table.price')}</p>
                        {confidenceLow ? (
                          <p className="text-muted-foreground" data-testid={`confidence-low-${price.marketplace}`}>
                            Price not confidently verified.
                          </p>
                        ) : showPrice && price.basePrice !== null ? (
                          <>
                            <p className="text-lg font-bold text-foreground">{formatPrice(price.basePrice, price.currency, localeBcp47)}</p>
                            <PriceSparkline asin={product.asin} marketplace={price.marketplace} currentPrice={price.basePrice ?? 0} />
                          </>
                        ) : isPending ? (
                          <p className="text-warning">{t('table.checking')}</p>
                        ) : <p className="text-muted-foreground">—</p>}
                      </div>

                      {canBuy && (
                        <div className="flex items-center gap-1.5 mb-2">
                          <span className="receipt-stamp shrink-0" aria-label="Verified Malta delivery">
                            <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                            MT
                          </span>
                          <span style={{ color: 'hsl(var(--trust))', fontSize: '11px' }}>Delivered to Malta</span>
                        </div>
                      )}

                      {cacheAgeSeconds && cacheAgeSeconds > 7 * 24 * 3600 && (
                        <div
                          role="alert"
                          className="rounded-sm border border-destructive/50 bg-destructive/5 px-2 py-1.5 text-xs text-destructive mb-1.5"
                        >
                          Price data is {Math.floor(cacheAgeSeconds / 86400)}d old — verify on Amazon before ordering
                        </div>
                      )}
                      {cacheAgeSeconds && cacheAgeSeconds > 900 && cacheAgeSeconds <= 7 * 24 * 3600 && (
                        <div className="rounded-sm border border-dashed border-warning/50 bg-warning/5 px-2 py-1.5 text-xs text-warning mb-1.5">
                          Prices checked {Math.round(cacheAgeSeconds / 60)}m ago — recheck before buying
                        </div>
                      )}
                      <div className="space-y-1.5">
                        {showAmazonCta && (
                          <StaleClickGate cacheAgeSeconds={cacheAgeSeconds} href={affiliateUrl} onRefresh={handleRecheckAll}>
                            {({ onClick }) => (
                              <Button asChild size="sm" variant={isCheapest && !confidenceLow ? 'default' : 'outline'} className={cn("w-full", clickedMarket === price.marketplace ? 'opacity-60 pointer-events-none' : '')}>
                                <a href={affiliateUrl} target="_blank" rel="noopener noreferrer sponsored" onClick={(e) => { umami.amazonClick(price.marketplace, product.asin); setClickedMarket(price.marketplace); setTimeout(() => setClickedMarket(null), 1500); onClick(e); }} className="inline-flex items-center justify-center gap-1.5"><ExternalLink className="h-3 w-3" />{confidenceLow ? 'Verify on Amazon' : t('table.seeOnAmazon', { marketplace: MARKETPLACE_DOMAINS[price.marketplace] })}</a>
                              </Button>
                            )}
                          </StaleClickGate>
                        )}
                      </div>
                    </div>
                  </RowFlash>
                );
              })}

              {pendingMarkets.map((mp) => {
                const pendingAffiliateUrl = affiliateUrls[mp]?.redirectUrl;
                return (
                  <div key={`pending-${mp}`} className="rounded border border-dashed border-border/40 bg-card/40 p-2">
                    <div className="flex items-center gap-2">
                      <span className="text-xl grayscale" aria-hidden="true">{MARKETPLACE_FLAGS[mp]}</span>
                      <span className="text-sm text-muted-foreground">{MARKETPLACE_NAMES[mp]}</span>
                      <span className="ml-auto inline-flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" />{t('table.checking')}</span>
                    </div>
                    <div className="mt-1.5 mb-2">
                      <div className="h-3 rounded bg-muted/60 animate-pulse" />
                    </div>
                    {pendingAffiliateUrl && (
                      <Button asChild size="sm" variant="outline" className="w-full">
                        <a href={pendingAffiliateUrl} target="_blank" rel="noopener noreferrer sponsored" onClick={() => umami.amazonClick(mp, product.asin)} className="inline-flex items-center justify-center gap-1.5">
                          <ExternalLink className="h-3 w-3" />
                          {t('table.seeOnAmazonShort')}
                        </a>
                      </Button>
                    )}
                  </div>
                );
              })}
              {missingMarkets.map((mp) => (
                <div key={`missing-${mp}`} className="rounded-sm border border-dashed border-border bg-card/40 p-2 text-sm text-muted-foreground">
                  <div className="flex items-center gap-2">
                    <span className="text-xl grayscale" aria-hidden="true">{MARKETPLACE_FLAGS[mp]}</span>
                    <span className="font-medium">{MARKETPLACE_NAMES[mp]}</span>
                    <span className="ml-auto text-xs">No offer found yet for {MARKETPLACE_NAMES[mp]}</span>
                  </div>
                  <div className="mt-2 text-xs">
                    <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider">Price</p>
                    <p>—</p>
                  </div>
                </div>
              ))}
            </div>

            {/* Actions — after price data so hierarchy is: price → data → action */}
            <div className="mt-3 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleRecheckAll}
                disabled={isAnyRechecking || recheckableMarketplaces.length === 0}
                className="w-full gap-1.5"
              >
                <RefreshCw className={cn('h-4 w-4', isAnyRechecking && 'animate-spin')} />
                {isAnyRechecking ? 'Rechecking...' : 'Recheck prices'}
              </Button>
              <ShareButton product={product} />
            </div>
          </div>
        )}
      </div>
    </article>
  );
}
