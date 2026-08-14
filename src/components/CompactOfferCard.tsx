import { Link } from 'react-router-dom';
import { useNavigate } from 'react-router-dom';
import { CheckCircle2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { MARKETPLACE_FLAGS, MARKETPLACE_NAMES } from '@/types/product';
import type { Product, MarketplacePrice } from '@/types/product';
import {
  findCheapestAvailable,
  findCheapestPending,
  findPriceSpread,
  formatPrice,
  canHaveAffiliateLink,
  formatFreshnessLabel,
  formatPriceTypeLabel,
} from '@/lib/products/helpers';
import { getProductPath } from '@/lib/seo';
import { useLocale } from '@/lib/i18n/LocaleContext';
import { affiliateApi } from '@/lib/api/affiliate';
import { PriceSparkline } from '@/components/PriceSparkline';
import { ProductAlertSignup } from '@/components/ProductAlertSignup';

const LOCALE_BCP47: Record<string, string> = {
  en: 'en-GB', it: 'it-IT', mt: 'mt-MT', es: 'es-ES', fr: 'fr-FR', de: 'de-DE',
};

function isConfirmedPurchasable(price: MarketplacePrice) {
  if (price.needsReverification) return false;
  return canHaveAffiliateLink(price);
}

interface CompactOfferCardProps {
  product: Product;
  isBiggestSavings?: boolean;
}

export function CompactOfferCard({ product, isBiggestSavings = false }: CompactOfferCardProps) {
  const { t, locale } = useLocale();
  const navigate = useNavigate();
  const localeBcp47 = LOCALE_BCP47[locale] || 'en-GB';

  const confirmedPrices = product.prices.filter(isConfirmedPurchasable);
  const best = findCheapestAvailable(confirmedPrices);
  const pending = best ? null : findCheapestPending(product.prices);
  const spread = findPriceSpread(confirmedPrices);
  const productPath = getProductPath(product.asin, product.canonicalTitle);
  const purchasableCount = confirmedPrices.length;
  // INV-PRICE-003: display-only band gating. Low suppresses the price number,
  // medium downgrades the confirmed treatment to an "Estimated" badge.
  const bestBand = best?.confidenceBand;
  const bestLow = bestBand === 'low';
  const bestMedium = bestBand === 'medium';
  const bestMarketplace = best?.marketplace;
  // Fallback through /api/affiliate/redirect so the affiliate tag is appended
  // and clickthrough_observations is written even when the API response did
  // not pre-populate price.affiliateUrl.
  const bestAmazonUrl = best?.affiliateUrl || (best && bestMarketplace
    ? affiliateApi.getRedirectUrl(product.asin, bestMarketplace)
    : null);

  return (
    <article
      data-testid="compact-offer-card"
      className="group relative flex flex-col overflow-hidden rounded-lg border border-border/70 bg-card shadow-sm transition-colors hover:border-primary/40 animate-card-enter"
    >
      {product.condition && product.condition !== 'new' && (
        <span className="absolute left-2 top-2 z-10 inline-flex items-center rounded-sm border border-dashed border-warning/50 bg-card/80 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-warning">
          {t(`condition.${product.condition === 'open-box' ? 'openBox' : product.condition}`)}
        </span>
      )}

      {/* Image stays secondary to the delivered price. */}
      <Link
        to={productPath}
        className="compact-offer-image relative grid h-[104px] shrink-0 place-items-center border-b border-border/50 bg-background px-3 py-2 focus:outline-none focus:ring-2 focus:ring-primary/40"
        aria-label={product.canonicalTitle}
      >
        <img
          src={product.canonicalImage}
          alt={product.canonicalTitle}
          loading="lazy"
          className="max-h-[92px] w-[82%] max-w-[82%] object-contain"
        />
      </Link>

      <div className="flex flex-1 flex-col gap-1.5 px-3 py-3">
        <Link to={productPath} className="focus:outline-none focus:ring-2 focus:ring-primary/40 rounded-sm">
          <h3
            className="text-[13px] font-semibold leading-snug text-foreground line-clamp-2"
            title={product.canonicalTitle}
          >
            {product.canonicalTitle}
          </h3>
        </Link>

        {best && bestLow ? (
          <div className="flex flex-col gap-1" data-testid={`confidence-low-${bestMarketplace}`}>
            <span className="text-xs text-muted-foreground">
              Base price from Amazon. Final price including shipping shown at checkout.
            </span>
            {bestAmazonUrl && (
              <a
                href={bestAmazonUrl}
                target="_blank"
                rel="noreferrer"
                className="text-xs font-medium text-primary underline-offset-2 hover:underline"
              >
                Verify on Amazon
              </a>
            )}
          </div>
        ) : best ? (
          <>
            <div className={`flex flex-col gap-0.5${bestLow ? ' opacity-60' : ''}`}>
              <div className="flex items-baseline justify-between gap-2">
                <span className={`text-[23px] font-bold leading-none${bestLow ? ' text-muted-foreground' : ' text-foreground'}`}>
                  {best.basePrice !== null
                    ? formatPrice(best.basePrice, best.currency, localeBcp47)
                    : <span className="text-sm text-muted-foreground">Checking price…</span>
                  }
                </span>
                <span className="inline-flex items-center gap-1 shrink-0">
                  <span className="text-sm leading-none" aria-hidden="true">
                    {MARKETPLACE_FLAGS[best.marketplace]}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {MARKETPLACE_NAMES[best.marketplace]}
                  </span>
                </span>
              </div>
              {best.basePrice !== null && (
                <>
                  <div className="text-xs text-muted-foreground">
                    {best.shippingPrice === 0
                      ? <span className="text-[hsl(var(--trust))] font-medium">Free delivery to Malta</span>
                      : best.shippingPrice !== null
                        ? <span>+ {formatPrice(best.shippingPrice, best.currency, localeBcp47)} delivery · <span className="font-medium">{formatPrice(best.totalPrice ?? (best.basePrice + best.shippingPrice), best.currency, localeBcp47)} total</span></span>
                        : best.needsHydration
                          ? <span>checking delivery cost…</span>
                          : <span>{t('card.shippingAtCheckout')}</span>
                    }
                  </div>
                  <span className="text-[10px] text-muted-foreground/60" data-testid="price-type-label">
                    {formatPriceTypeLabel(best)}
                  </span>
                </>
              )}
              <span
                className={`text-[10px] ${(best.ageMinutes ?? 0) >= 720 ? 'text-warning/70' : 'text-muted-foreground/50'}`}
                data-testid="freshness-label"
              >
                {(best.basePriceSource as string) === 'pa-api'
                  ? `Live price · ${(best.ageMinutes ?? 0) < 60 ? `${best.ageMinutes ?? 0}m ago` : `${Math.floor((best.ageMinutes ?? 0) / 60)}h ago`}`
                  : formatFreshnessLabel(best.ageMinutes)
                }
              </span>
            </div>
            {spread && spread.savings >= 3 && best.confidenceBand !== 'low' && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 2 }}>
                <span style={{ width: 6, height: 6, borderRadius: '50%', background: 'hsl(var(--accent-coin))' }} />
                <span className="text-xs font-medium" style={{ color: 'hsl(var(--accent-coin))' }}>
                  Save €{spread.savings.toFixed(0)} vs {MARKETPLACE_NAMES[spread.worst.marketplace]}
                </span>
              </div>
            )}
            {best.confidenceBand !== 'low' && (
              <div className="flex items-center gap-1">
                <CheckCircle2 className="h-3 w-3 text-[hsl(var(--trust))]" aria-hidden="true" />
                <span className="text-[11px] font-semibold" style={{ color: 'hsl(var(--trust))' }}>
                  Delivered to Malta
                </span>
              </div>
            )}
            <PriceSparkline asin={product.asin} marketplace={best.marketplace} currentPrice={best.totalPrice ?? best.basePrice ?? 0} />
            {bestMedium ? (
              <Badge
                variant="estimated"
                className="self-start text-[10px] px-1.5 py-0.5"
                data-testid={`confidence-medium-${bestMarketplace}`}
              >
                Estimated
              </Badge>
            ) : bestBand === 'high' ? (
              <span
                className="sr-only"
                data-testid={`confidence-high-${bestMarketplace}`}
              >
                Confirmed
              </span>
            ) : null}

            <div className="flex items-center gap-1 truncate text-[11px] text-muted-foreground">
              <span className="truncate">
                {purchasableCount === 1
                  ? t('deals.marketplaceOne')
                  : t('deals.marketplaceMany', { count: purchasableCount })}
              </span>
            </div>
            {best.sessionConfidence === 'session_suspect' && (
              <p className="text-[11px] text-warning">Verify on Amazon</p>
            )}
            {best.priceConsistencyWarning && (
              <p className="text-[11px] text-warning">Price varies — check Amazon</p>
            )}
          </>
        ) : pending && pending.basePrice !== null ? (
          // Honest pending state (INV-SANITY-001 / trust-first):
          // show the item price with explicit "+ delivery not yet confirmed"
          // so users always know what we know and what we don't.
          <div data-testid="compact-offer-pending" className="space-y-1">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[18px] font-bold leading-none text-foreground">
                from {formatPrice(pending.basePrice, pending.currency, localeBcp47)}
              </span>
              <span className="text-sm leading-none" aria-hidden="true">
                {MARKETPLACE_FLAGS[pending.marketplace]}
              </span>
            </div>
            <p className="text-[10px] text-muted-foreground">
              + shipping shown at checkout on Amazon
            </p>
            <ProductAlertSignup canonicalProductId={product.asin} productTitle={product.canonicalTitle} compact={true} defaultPriceThreshold={pending.basePrice} />
          </div>
        ) : (
          <div className="space-y-1.5">
            <p className="text-xs text-muted-foreground">Not yet verified for Malta delivery</p>
            <ProductAlertSignup canonicalProductId={product.asin} productTitle={product.canonicalTitle} compact={true} />
          </div>
        )}

        <div className="mt-auto pt-1">
          <Button
            variant="outline"
            size="sm"
            className="h-9 w-full text-xs font-medium"
            onClick={() => navigate(productPath)}
          >
            {t('deals.compareN', { count: product.prices.length })}
          </Button>
        </div>
      </div>
    </article>
  );
}
