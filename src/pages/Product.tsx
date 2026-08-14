/**
 * Product Page - exact-product marketplace decision view
 * 
 * URL structure: /product/{asin}
 * Legacy slug-ASIN URLs are still accepted by extractAsinFromUrl.
 */

import { useState, useEffect } from 'react';
import { umami } from '@/lib/umami';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SEOHead } from '@/components/SEOHead';
import { useProduct, useMarketplaceDisplay } from '@/hooks/useProducts';
import { RelatedProducts } from '@/components/RelatedProducts';
import { MarketplaceSnapshotBadge } from '@/components/MarketplaceSnapshotBadge';
import { extractAsinFromUrl, generateProductExplanation } from '@/lib/seo';
import { productLd, breadcrumbLd } from '@/lib/seo/jsonld';
import { JsonLd } from '@/components/JsonLd';
import { findCheapestAvailable, canHaveAffiliateLink, formatFreshnessLabel, formatPriceTypeLabel, findPriceSpread } from '@/lib/products/helpers';
import { productsApi } from '@/lib/api/products';
import { affiliateApi } from '@/lib/api/affiliate';
import { MARKETPLACE_FLAGS, MARKETPLACE_NAMES, type Marketplace, type MarketplacePrice } from '@/types/product';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ProductAlertSignup } from '@/components/ProductAlertSignup';
import { Info, TrendingDown, Truck, ShieldCheck, ArrowLeft, RefreshCw, ExternalLink } from 'lucide-react';
import { StaleClickGate } from '@/components/StaleClickGate';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

type OfferConfidence =
  | 'CONFIRMED_TOTAL'
  | 'CONFIRMED_DELIVERY'
  | 'ESTIMATED_TOTAL'
  | 'SHIPPING_NOT_STATED'
  | 'DELIVERY_NOT_CONFIRMED'
  | 'DELIVERY_UNAVAILABLE'
  | 'HYDRATION_FAILED'
  | 'STALE'
  | 'UNKNOWN';

const CONFIDENCE_LABEL: Record<OfferConfidence, string> = {
  CONFIRMED_TOTAL:        'Confirmed — delivery included',
  CONFIRMED_DELIVERY:     'Delivery confirmed',
  ESTIMATED_TOTAL:        'Estimated total',
  SHIPPING_NOT_STATED:    'Shipping not stated by Amazon',
  DELIVERY_NOT_CONFIRMED: 'Delivery unconfirmed',
  DELIVERY_UNAVAILABLE:   'Unavailable to Malta',
  HYDRATION_FAILED:       'Could not verify',
  STALE:                  'Data may be outdated',
  UNKNOWN:                'Not yet checked',
};

function classifyOffer(price?: MarketplacePrice): {
  confidence: OfferConfidence;
  deliveryStatus: string;
  failureReason: string | null;
  sourceMethod: string;
} {
  if (!price) {
    return { confidence: 'UNKNOWN', deliveryStatus: 'No offer found yet', failureReason: 'NO_OFFER_FOUND', sourceMethod: 'unknown' };
  }
  if (price.freshnessScore === 'stale' || price.freshnessScore === 'expired') {
    return { confidence: 'STALE', deliveryStatus: 'Stale data', failureReason: 'STALE', sourceMethod: price.shippingPriceSource || price.verificationTier || 'unknown' };
  }
  if (price.needsHydration) {
    return { confidence: 'DELIVERY_NOT_CONFIRMED', deliveryStatus: 'Delivery not confirmed', failureReason: 'HYDRATION_PENDING', sourceMethod: price.shippingPriceSource || price.verificationTier || 'unknown' };
  }
  if (price.availabilityStatus === 'hard_unavailable' || price.availabilityStatus === 'not_sold_here') {
    return {
      confidence: 'DELIVERY_UNAVAILABLE',
      deliveryStatus: price.availabilityStatus === 'hard_unavailable' ? 'Out of stock' : 'Not sold here',
      failureReason: price.availabilityStatus === 'hard_unavailable' ? 'OUT_OF_STOCK' : 'NOT_SOLD_IN_MARKETPLACE',
      sourceMethod: price.shippingPriceSource || price.verificationTier || 'unknown',
    };
  }
  if (price.availabilityStatus === 'no_malta_shipping') {
    return { confidence: 'DELIVERY_UNAVAILABLE', deliveryStatus: 'Unavailable to Malta', failureReason: 'DELIVERY_UNAVAILABLE', sourceMethod: price.shippingPriceSource || price.verificationTier || 'unknown' };
  }
  if (price.totalPrice !== null && (price.shippingPriceSource === 'confirmed' || price.shippingPriceSource === 'cart-simulated' || price.verificationTier === 'confirmed')) {
    return { confidence: 'CONFIRMED_TOTAL', deliveryStatus: 'Confirmed delivery', failureReason: null, sourceMethod: price.shippingPriceSource || price.verificationTier || 'direct scrape' };
  }
  if (price.shippingPrice !== null) {
    const isEstimated = price.shippingPriceSource === 'estimated' || price.shippingPriceSource === 'inferred';
    return {
      confidence: isEstimated ? 'ESTIMATED_TOTAL' : 'CONFIRMED_DELIVERY',
      deliveryStatus: isEstimated ? 'Estimated delivery' : 'Confirmed delivery',
      failureReason: price.totalPrice === null ? 'TOTAL_NOT_CONFIRMED' : null,
      sourceMethod: price.shippingPriceSource || price.verificationTier || 'unknown',
    };
  }
  if (price.shippingPriceSource === 'checkout-only' || price.verificationTier === 'checkout-only') {
    return { confidence: 'DELIVERY_NOT_CONFIRMED', deliveryStatus: 'Delivery not confirmed', failureReason: 'CHECKOUT_ONLY_SHIPPING', sourceMethod: 'checkout-only' };
  }
  return { confidence: 'SHIPPING_NOT_STATED', deliveryStatus: 'Shipping not stated', failureReason: 'SHIPPING_NOT_STATED', sourceMethod: price.shippingPriceSource || price.verificationTier || 'unknown' };
}

const TRACKED_MARKETPLACES: Marketplace[] = ['DE', 'IT', 'FR', 'ES'];
const MARKETPLACE_DOMAINS: Record<Marketplace, string> = {
  DE: 'amazon.de',
  IT: 'amazon.it',
  FR: 'amazon.fr',
  ES: 'amazon.es',
};

function formatMoney(value: number | null | undefined, currency: string | null | undefined) {
  if (value === null || value === undefined) return '—';
  return `${currency || '€'}${value.toFixed(2)}`;
}

function formatFreshness(price?: MarketplacePrice) {
  if (!price?.lastChecked) return 'Not checked yet';
  const ageMinutes = typeof price.ageMinutes === 'number'
    ? price.ageMinutes
    : Math.max(1, Math.round((Date.now() - new Date(price.lastChecked).getTime()) / 60_000));
  return formatFreshnessLabel(Number.isFinite(ageMinutes) ? ageMinutes : null);
}

// Route fallback clicks through /api/affiliate/redirect so the affiliate tag is
// appended server-side and clickthrough_observations gets a row even when the
// API response did not pre-populate price.affiliateUrl.
function amazonProductUrl(asin: string, marketplace: Marketplace) {
  return affiliateApi.getRedirectUrl(asin, marketplace);
}

/**
 * Fire a click_verify event so the backend can record the price the user
 * actually saw on the product page. The request is keepalive so the
 * navigation to Amazon does not abort it.
 *
 * Never throws — analytics must never break a click.
 */
function fireClickVerify(asin: string, price: MarketplacePrice | undefined) {
  if (!price || typeof window === 'undefined') return;
  try {
    const body = JSON.stringify({
      type: 'click_verify',
      sessionId: typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `s-${Date.now()}`,
      asin: asin.toUpperCase(),
      marketplace: price.marketplace,
      displayedTotal: typeof price.totalPrice === 'number' ? price.totalPrice : null,
      displayedBasePrice: typeof price.basePrice === 'number' ? price.basePrice : null,
    });
    fetch('/api/analytics', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Swallow — analytics must never break the affiliate click.
  }
}

const Product = () => {
  const { asin: asinParam, slug } = useParams<{ asin?: string; slug?: string }>();
  const navigate = useNavigate();
  const [trackingState, setTrackingState] = useState<null | 'pending' | 'error'>(null);

  const handleBack = () => {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate('/compare');
    }
  };

  const routeValue = asinParam || slug;
  const asin = routeValue ? extractAsinFromUrl(routeValue) : null;

  const { data: product, isLoading, isError, error } = useProduct(asin?.toUpperCase());
  const { data: marketplaceDisplay } = useMarketplaceDisplay(asin?.toUpperCase());

  useEffect(() => {
    if (asin) umami.productView(asin.toUpperCase());
  }, [asin]);

  const handleAddToTracking = async () => {
    if (!asin) return;
    setTrackingState('pending');
    try {
      await productsApi.ingest({ asin: asin.toUpperCase() });
      window.location.reload();
    } catch {
      setTrackingState('error');
    }
  };

  if (!asin) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <Header />
        <main id="main-content" tabIndex={-1} className="flex-1 py-16">
          <div className="container max-w-2xl">
            <Alert variant="destructive">
              <Info className="h-4 w-4" />
              <AlertDescription>
                This does not look like a valid Amazon ASIN. Search by product name or paste an Amazon URL.
              </AlertDescription>
            </Alert>
            <Button type="button" variant="outline" onClick={handleBack} className="mt-6 gap-2">
              <ArrowLeft className="h-4 w-4" />
              Back
            </Button>
          </div>
        </main>
        <Footer />
      </div>
    );
  }


  if (isLoading) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <Header />
        <main id="main-content" tabIndex={-1} className="flex-1 py-16">
          <div className="container text-center text-muted-foreground">Loading…</div>
        </main>
        <Footer />
      </div>
    );
  }

  if (isError) {
    const message = error instanceof Error ? error.message : '';
    const errorReason = (error as any)?.reason;
    const isMissing = /not found|404/i.test(message);
    const isNoMaltaDelivery =
      isMissing &&
      (message.includes('no_malta_delivery_confirmed') ||
       errorReason === 'no_malta_delivery_confirmed');
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <Header />
        <main id="main-content" tabIndex={-1} className="flex-1 py-16">
          <div className="container max-w-2xl">
            {isNoMaltaDelivery ? (
              <>
                <Alert variant="destructive">
                  <Info className="h-4 w-4" />
                  <AlertDescription>
                    We checked all four Amazon EU marketplaces. None of them deliver this product to Malta.
                    This may change — set a price alert and we'll notify you if it becomes available.
                  </AlertDescription>
                </Alert>
                <div className="mt-6">
                  <ProductAlertSignup
                    canonicalProductId={asin}
                    productTitle={asin}
                    defaultPriceThreshold={undefined}
                    currency="€"
                  />
                </div>
              </>
            ) : (
              <Alert variant={isMissing ? 'default' : 'destructive'}>
                <Info className="h-4 w-4" />
                <AlertDescription>
                  {isMissing
                    ? 'This product is not in our catalog yet.'
                    : `We could not check this product right now. ${message || 'Please try again.'}`}
                </AlertDescription>
              </Alert>
            )}
            <div className="mt-6 flex flex-wrap gap-3">
              {isMissing && !isNoMaltaDelivery && (
                <Button type="button" onClick={handleAddToTracking} disabled={trackingState === 'pending'}>
                  {trackingState === 'pending' ? 'Adding…' : 'Add to tracking'}
                </Button>
              )}
              <Button type="button" variant="outline" onClick={handleBack} className="gap-2">
                <ArrowLeft className="h-4 w-4" />
                Back
              </Button>
            </div>
            {trackingState === 'error' && (
              <p className="mt-3 text-sm text-destructive">Could not add this ASIN to tracking right now.</p>
            )}
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  if (!product) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <Header />
        <main id="main-content" tabIndex={-1} className="flex-1 py-16">
          <div className="container text-center">
            <h1 className="text-3xl font-bold mb-4">Product Not Found</h1>
            <p className="text-muted-foreground mb-8">
              This product is not in our database or the URL is incorrect.
            </p>
            <Link to="/" className="text-primary hover:underline">
              Return to Home
            </Link>
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  const cheapest = findCheapestAvailable(product.prices);
  const availableCount = product.prices.filter(p => canHaveAffiliateLink(p)).length;
  // Earned cross-marketplace "wow" — only when material (>= €5).
  const priceSpread = findPriceSpread(product.prices);
  const savings = priceSpread && priceSpread.savings >= 5 ? priceSpread : null;

  const breadcrumbs = [
    { name: 'Home', url: 'https://prezzreali.mt/' },
    { name: 'Products', url: 'https://prezzreali.mt/compare' },
    { name: product.canonicalTitle, url: `https://prezzreali.mt/product/${asin.toLowerCase()}` },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <JsonLd id="ld-product" data={productLd(product, asin.toLowerCase())} />
      <JsonLd id="ld-breadcrumb" data={breadcrumbLd(breadcrumbs)} />
      <SEOHead
        product={product}
        type="product"
        breadcrumbs={breadcrumbs}
      />
      
      <Header />
      
      <main id="main-content" tabIndex={-1} className="flex-1 py-8">
        <div className="container">
          {/* Back button */}
          <button
            type="button"
            onClick={handleBack}
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors mb-4"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Back</span>
          </button>

          {/* Breadcrumbs */}
          <nav className="text-sm text-muted-foreground mb-6" aria-label="Breadcrumb">
            <ol className="flex items-center gap-2">
              <li><Link to="/" className="hover:text-foreground">Home</Link></li>
              <li>/</li>
              <li><Link to="/compare" className="hover:text-foreground">Compare</Link></li>
              <li>/</li>
              <li className="text-foreground font-medium truncate max-w-[300px]">
                {product.canonicalTitle}
              </li>
            </ol>
          </nav>

          {/* H1 - SEO Critical */}
          <h1 className="text-2xl md:text-3xl font-bold text-foreground mb-6">
            {product.canonicalTitle}
          </h1>

          {/* Product Description */}
          <p className="text-muted-foreground mb-6 max-w-3xl">
            {generateProductExplanation(product)}
          </p>

          {/* Quick Stats */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-8">
            {cheapest && (
              <div className="flex items-center gap-3 p-4 bg-success/10 rounded-lg border border-success/20">
                <TrendingDown className="h-5 w-5 text-success" />
                <div>
                  <p className="text-sm text-muted-foreground">Lowest listed price</p>
                  <p className="text-lg font-bold text-success">
                    From {cheapest.currency}{cheapest.basePrice?.toFixed(2)} on {MARKETPLACE_NAMES[cheapest.marketplace]}
                  </p>
                  {savings && (
                    <p className="mt-0.5 text-xs font-semibold text-success" data-testid="product-savings">
                      {savings.cheapest.currency}{Math.round(savings.savings)} cheaper than Amazon {MARKETPLACE_NAMES[savings.worst.marketplace]}
                    </p>
                  )}
                </div>
              </div>
            )}

            <div className="flex items-center gap-3 p-4 bg-muted/50 rounded-lg border">
              <Truck className="h-5 w-5 text-muted-foreground" />
              <div>
                <p className="text-sm text-muted-foreground">Available from</p>
                <p className="text-lg font-bold">
                  {availableCount} of {product.prices.length} marketplaces
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 p-4 bg-muted/50 rounded-lg border">
              <ShieldCheck className="h-5 w-5 text-muted-foreground" />
              <div>
                <p className="text-sm text-muted-foreground">Price shown</p>
                <p className="text-lg font-bold">Item price only</p>
              </div>
            </div>
          </div>

          {product.prices.some(p => p.ageMinutes != null && p.ageMinutes > 1440) && (
            <p className="mb-3 text-xs text-muted-foreground/85 flex items-center gap-1.5">
              <span aria-hidden="true">⚠</span>
              Some prices were last verified over 24 hours ago — open Amazon to confirm the current price before buying.
            </p>
          )}
          <section className="rounded-lg border bg-card">
            <div className="border-b px-4 py-3 sm:px-5">
              <h2 className="text-lg font-semibold text-foreground">All four Amazon EU marketplaces</h2>
              <p className="mt-1 text-sm text-muted-foreground">
                Item price from each marketplace. Delivery to Malta is shown when confirmed. Prices are checked periodically — may differ from what you see on Amazon right now.
              </p>
            </div>
            <div className="divide-y">
              {TRACKED_MARKETPLACES.map((marketplace) => {
                const price = product.prices.find((row) => row.marketplace === marketplace);
                const snapshotRow = marketplaceDisplay?.marketplaces?.find(
                  (row) => row.marketplace === `amazon.${marketplace.toLowerCase()}`,
                );
                const showSnapshotInTotal =
                  (price?.totalPrice === null || price?.totalPrice === undefined) &&
                  (snapshotRow?.displayState === 'LAST_CONFIRMED_WITH_RECENT_FAILURE' ||
                    snapshotRow?.displayState === 'LAST_CONFIRMED_STALE');
                const reverifying = price?.needsReverification === true;
                const { confidence } = classifyOffer(price);
                const isDeliveryUnavailable = confidence === 'DELIVERY_UNAVAILABLE';
                const openUrl = isDeliveryUnavailable ? null : (price?.affiliateUrl || (price ? amazonProductUrl(product.asin, marketplace) : null));
                const hasBasePrice = typeof price?.basePrice === 'number' && price.basePrice > 0;
                const confidenceLow = !reverifying && price?.confidenceBand === 'low' && !hasBasePrice;
                return (
                  <div
                    key={marketplace}
                    className="grid gap-3 px-4 py-4 sm:px-5 lg:grid-cols-[140px_1fr_auto_170px] lg:items-center"
                    data-testid={`marketplace-row-${marketplace}`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 font-semibold text-foreground">
                        <span aria-hidden="true">{MARKETPLACE_FLAGS[marketplace]}</span>
                        <span>{MARKETPLACE_NAMES[marketplace]}</span>
                      </div>
                      <div className="mt-1 font-mono text-xs text-muted-foreground">{MARKETPLACE_DOMAINS[marketplace]}</div>
                    </div>

                    {reverifying ? (
                      <div
                        className="col-span-3 flex items-center gap-2 text-sm text-muted-foreground"
                        data-testid={`reverifying-${marketplace}`}
                      >
                        <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                        <span>Reverifying…</span>
                      </div>
                    ) : confidenceLow ? (
                      <div
                        className="col-span-3 flex flex-col gap-2 text-sm"
                        data-testid={`confidence-low-${marketplace}`}
                      >
                        <span className="text-muted-foreground">
                          Price not confidently verified — open Amazon to confirm.
                        </span>
                        {openUrl && (
                          <Button asChild size="sm" variant="outline" className="gap-2 self-start">
                            <a
                              href={openUrl}
                              target="_blank"
                              rel="noreferrer"
                              onClick={() => fireClickVerify(product.asin, price)}
                            >
                              Verify on Amazon
                              <ExternalLink className="h-3.5 w-3.5" />
                            </a>
                          </Button>
                        )}
                      </div>
                    ) : (
                      <>
                        <div className="text-sm">
                          {showSnapshotInTotal && snapshotRow && price?.basePrice == null ? (
                            <MarketplaceSnapshotBadge row={snapshotRow} />
                          ) : (
                            <div>
                              <div className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                                {price ? formatPriceTypeLabel(price) : 'Item price'}
                              </div>
                              <div className="text-xl font-bold text-foreground leading-tight">
                                {price?.basePrice != null ? formatMoney(price.basePrice, price.currency) : '—'}
                              </div>
                              {!price && (
                                <div className="text-xs text-muted-foreground mt-1">
                                  No offer found yet
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </>
                    )}

                    <div className="text-xs text-muted-foreground">
                      {!reverifying && !confidenceLow && formatFreshness(price)}
                    </div>

                    <div className="lg:text-right">
                      {reverifying || confidenceLow ? null : isDeliveryUnavailable ? (
                        <span className="text-xs text-muted-foreground">Doesn't ship to Malta</span>
                      ) : openUrl ? (
                        <StaleClickGate
                          cacheAgeSeconds={price?.ageMinutes != null ? price.ageMinutes * 60 : undefined}
                          href={openUrl}
                        >
                          {({ onClick }) => (
                            <Button asChild size="sm" variant="outline" className="gap-2">
                              <a
                                href={openUrl}
                                target="_blank"
                                rel="noreferrer"
                                onClick={(e) => {
                                  fireClickVerify(product.asin, price);
                                  onClick?.(e);
                                }}
                              >
                                Buy on Amazon.{marketplace.toLowerCase()}
                                <ExternalLink className="h-3.5 w-3.5" />
                              </a>
                            </Button>
                          )}
                        </StaleClickGate>
                      ) : (
                        <Button size="sm" variant="outline" disabled>
                          Buy on Amazon.{marketplace.toLowerCase()}
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Price alert signup — only when no confirmed purchasable offer */}
          {cheapest === null && (
            <div className="mt-8">
              <ProductAlertSignup
                canonicalProductId={product.id || asin}
                productTitle={product.canonicalTitle}
                defaultPriceThreshold={undefined}
                currency="€"
              />
            </div>
          )}

          <RelatedProducts currentAsin={asin.toUpperCase()} />

          {/* Additional SEO Content */}
          <section className="mt-12 prose prose-sm max-w-3xl">
            <h2 className="text-xl font-semibold mb-4">
              About Amazon Delivery to Malta
            </h2>
            <p className="text-muted-foreground">
              Not all Amazon marketplaces ship to Malta, and those that do often have
              different shipping costs. We compare prices from Amazon Germany (DE),
              Italy (IT), France (FR), and Spain (ES) to find you the best total
              price including delivery.
            </p>
            <p className="text-muted-foreground mt-4">
              Some products may show a lower base price on certain marketplaces, but 
              when you add shipping or discover they won't deliver to Malta, the "deal" 
              disappears. PrezzReali shows you the truth upfront.
            </p>
          </section>

          {/* Related searches for long-tail SEO */}
          <section className="mt-8">
            <h3 className="text-sm font-medium text-muted-foreground mb-3">
              Related Searches
            </h3>
            <div className="flex flex-wrap gap-2">
              <span className="px-3 py-1 bg-muted rounded-full text-sm">
                {product.canonicalTitle} price Malta
              </span>
              <span className="px-3 py-1 bg-muted rounded-full text-sm">
                buy {product.canonicalTitle} Amazon Malta
              </span>
              <span className="px-3 py-1 bg-muted rounded-full text-sm">
                {product.canonicalTitle} shipping Malta
              </span>
            </div>
          </section>
        </div>
      </main>

      <Footer />
    </div>
  );
};

export default Product;
