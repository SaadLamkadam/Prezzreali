/**
 * Compare-page card for a catalog product whose Malta delivery is not confirmed
 * (the V1 default — we never confirm shipping). It is NOT greyed out: it shows
 * the honest base price ("From €X", never a delivered total) with a clear
 * "shipping at checkout" caveat underneath.
 *
 * Truth contract:
 *   - show the lowest BASE price only, labelled "From €…" — never a delivered
 *     total, never "best deal / cheapest / confirmed / free shipping"
 *   - always carry the "shipping calculated at checkout" caveat so the base
 *     price is never mistaken for a delivered price
 *   - when no base price is known yet, show the "in catalog, price pending"
 *     state instead of inventing a number
 */

import { useNavigate } from 'react-router-dom';
import { PackageSearch, ArrowUpRight, TrendingDown } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useLocale } from '@/lib/i18n/LocaleContext';
import { getProductPath } from '@/lib/seo';
import { findCheapestAvailable, formatPrice, findPriceSpread } from '@/lib/products/helpers';
import { MARKETPLACE_NAMES, type Product } from '@/types/product';

interface CatalogMatchCardProps {
  product: Product;
  /** True when the upstream search payload is from a stale cache. */
  stale?: boolean;
}

export function CatalogMatchCard({ product, stale = false }: CatalogMatchCardProps) {
  const { t, locale } = useLocale();
  const navigate = useNavigate();
  const productPath = getProductPath(product.asin, product.canonicalTitle);
  const cheapest = findCheapestAvailable(product.prices);
  const hasPrice = !!cheapest && typeof cheapest.basePrice === 'number' && cheapest.basePrice > 0;
  // A price-less card must still be useful: link straight to Amazon so the user
  // can check the live price (and we earn the click) instead of a dead "pending".
  const amazonUrl =
    (product.prices ?? []).find((p) => p.affiliateUrl)?.affiliateUrl ||
    `https://www.amazon.de/dp/${product.asin}`;
  // The earned "wow": a real cross-marketplace saving the shopper would never
  // have found (they'd have checked one Amazon). Only celebrate when it's
  // material (≥ €5) so we never manufacture excitement.
  const spread = findPriceSpread(product.prices);
  const savings = spread && spread.savings >= 5 ? spread : null;

  return (
    <article
      className="group relative flex flex-col gap-3 rounded-xl border border-border/60 bg-card p-4 transition-all duration-200 ease-out hover:-translate-y-0.5 hover:border-border hover:shadow-md focus-within:-translate-y-0.5 cursor-pointer"
      data-testid="catalog-match-card"
      aria-label={t('compare.catalogMatchCardAria', { title: product.canonicalTitle })}
      onClick={() => navigate(productPath)}
    >
      <div className="flex items-start gap-3">
        {product.canonicalImage ? (
          <img
            src={product.canonicalImage}
            alt=""
            loading="lazy"
            width={72}
            height={72}
            className="h-18 w-18 rounded-lg object-contain bg-muted/30 shrink-0 transition-transform duration-200 ease-out group-hover:scale-[1.03]"
            style={{ height: 72, width: 72 }}
          />
        ) : (
          <div className="h-[72px] w-[72px] rounded-lg bg-muted/30 shrink-0 flex items-center justify-center" aria-hidden="true">
            <PackageSearch className="h-5 w-5 text-muted-foreground/60" />
          </div>
        )}
        <div className="min-w-0 flex-1 space-y-1.5">
          <h3 className="text-sm font-semibold text-foreground leading-snug line-clamp-2">
            {product.canonicalTitle}
          </h3>
          {hasPrice ? (
            <div className="space-y-1">
              <div className="flex items-baseline gap-1.5">
                <span className="text-xl font-bold text-foreground tabular-nums tracking-tight">
                  {t('compare.catalogMatchCardFrom')} {formatPrice(cheapest!.basePrice, cheapest!.currency, locale)}
                </span>
                <span className="text-xs text-muted-foreground">
                  {t('compare.catalogMatchCardOn', { marketplace: MARKETPLACE_NAMES[cheapest!.marketplace] })}
                </span>
              </div>
              {savings && (
                <span
                  className="inline-flex w-fit items-center gap-1 rounded-full bg-success/10 px-2 py-0.5 text-xs font-semibold text-success"
                  data-testid="catalog-match-savings"
                >
                  <TrendingDown className="h-3 w-3" aria-hidden="true" />
                  {t('compare.savingsBadge', {
                    amount: `${savings.cheapest.currency}${Math.round(savings.savings)}`,
                    marketplace: MARKETPLACE_NAMES[savings.worst.marketplace],
                  })}
                </span>
              )}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground" data-testid="catalog-match-status">
              {t('compare.catalogMatchCardUpdating')}
            </p>
          )}
        </div>
      </div>

      {/* Honest delivery caveat — the "text under", never a grey-out. */}
      <p className="text-xs text-muted-foreground/85 flex items-center gap-1.5" data-testid="catalog-match-shipping-note">
        <span aria-hidden="true">🚚</span>
        {t('compare.catalogMatchCardShippingNote')}
      </p>

      {stale && (
        <p className="text-xs text-warning" data-testid="catalog-match-stale-note">
          {t('compare.catalogMatchCardStaleNote')}
        </p>
      )}

      <div className="mt-auto flex items-center justify-between pt-1">
        <Badge variant="outline" className="text-[11px] font-medium border-border/60 text-muted-foreground" data-testid="catalog-match-badge">
          {t('compare.catalogMatchCardBadge')}
        </Badge>
        {hasPrice ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="text-primary hover:text-primary gap-1 -mr-2"
            onClick={(e) => { e.stopPropagation(); navigate(productPath); }}
            data-testid="catalog-match-cta"
          >
            {t('compare.catalogMatchCardCta')}
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        ) : (
          <a
            href={amazonUrl}
            target="_blank"
            rel="sponsored noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline -mr-1"
            data-testid="catalog-match-cta"
          >
            {t('compare.catalogMatchCardCheckAmazon')}
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        )}
      </div>
    </article>
  );
}
