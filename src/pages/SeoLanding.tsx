/**
 * Programmatic SEO landing page — `/cheapest-amazon-for-:slug-in-malta`.
 *
 * SPA-rendered counterpart to the backend SSR landing (seoLandingPages.js).
 * Reads the product by ASIN parsed from the slug suffix; never claims
 * confirmed Malta delivery unless the underlying row says so.
 */
import { useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import { Helmet } from 'react-helmet-async';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';
import { useProduct } from '@/hooks/useProducts';
import { useLocale } from '@/lib/i18n/LocaleContext';
import { findCheapestAvailable } from '@/lib/products/helpers';
import {
  MARKETPLACE_DOMAINS,
  MARKETPLACE_NAMES,
  type Marketplace,
  type MarketplacePrice,
} from '@/types/product';
import { cn } from '@/lib/utils';
import { ExternalLink } from 'lucide-react';

const TRACKED: Marketplace[] = ['DE', 'IT', 'FR', 'ES'];

function parseSlug(slug: string | undefined): { asin: string | null } {
  if (!slug) return { asin: null };
  const match = slug.match(/(?:^|-)([A-Z0-9]{10})$/i);
  if (!match) return { asin: null };
  const asin = match[1].toUpperCase();
  if (!/^B[A-Z0-9]{9}$|^[0-9]{10}$/.test(asin)) return { asin: null };
  return { asin };
}

function hoursSince(date: Date | string | undefined | null): number | null {
  if (!date) return null;
  const t = typeof date === 'string' ? Date.parse(date) : date.getTime();
  if (!Number.isFinite(t)) return null;
  return Math.max(0, Math.round((Date.now() - t) / 3_600_000));
}

function formatPrice(value: number | null | undefined, currency: string | null | undefined): string {
  if (value === null || value === undefined) return '—';
  return `${currency || '€'}${value.toFixed(2)}`;
}

const SeoLanding = () => {
  const { slug } = useParams<{ slug: string }>();
  const { t } = useLocale();
  const { asin } = parseSlug(slug);
  const { data: product, isLoading, isError, refetch } = useProduct(asin || undefined);

  useEffect(() => {
    if (asin) document.documentElement.dataset.seoLanding = asin;
  }, [asin]);

  if (!asin) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <Helmet>
          <title>{t('seoLanding.notFound.title')}</title>
        </Helmet>
        <Header />
        <main id="main-content" tabIndex={-1} className="flex-1 py-16">
          <div className="container max-w-2xl text-center">
            <h1 className="text-2xl font-bold mb-4">{t('seoLanding.notFound.heading')}</h1>
            <p className="text-muted-foreground mb-6">{t('seoLanding.notFound.body')}</p>
            <Link to="/" className="text-primary hover:underline">
              {t('seoLanding.notFound.home')}
            </Link>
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
        <main id="main-content" tabIndex={-1} className="flex-1 py-8">
          <div className="container max-w-3xl space-y-4">
            <Skeleton className="h-8 w-3/4" />
            <Skeleton className="h-[200px] w-full" />
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  if (isError || !product) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <Helmet>
          <title>{t('seoLanding.error.title')}</title>
        </Helmet>
        <Header />
        <main id="main-content" tabIndex={-1} className="flex-1 py-16">
          <div className="container max-w-2xl text-center">
            <h1 className="text-2xl font-bold mb-4">{t('seoLanding.error.heading')}</h1>
            <p className="text-muted-foreground mb-6">{t('seoLanding.error.body')}</p>
            <div className="flex justify-center gap-3">
              <Button type="button" onClick={() => void refetch()}>
                {t('seoLanding.error.retry')}
              </Button>
              <Link to="/" className="inline-flex items-center text-primary hover:underline">
                {t('seoLanding.notFound.home')}
              </Link>
            </div>
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  const cheapest = findCheapestAvailable(product.prices);
  const cheapestMarketplace = cheapest?.marketplace;
  const cheapestTld = cheapestMarketplace
    ? MARKETPLACE_DOMAINS[cheapestMarketplace].replace('amazon.', '')
    : null;
  const cheapestBase = cheapest?.basePrice ?? null;
  const cheapestImage = product.canonicalImage || '';
  const canonicalUrl = `https://prezzreali.mt/cheapest-amazon-for-${slug}-in-malta`;
  const title = product.canonicalTitle;
  const ageHours = cheapest ? hoursSince(cheapest.lastChecked) : null;
  const isStale = ageHours !== null && ageHours > 48;

  const orderedPrices: MarketplacePrice[] = [...product.prices].sort((a, b) => {
    const at = a.totalPrice ?? a.basePrice ?? Number.POSITIVE_INFINITY;
    const bt = b.totalPrice ?? b.basePrice ?? Number.POSITIVE_INFINITY;
    return at - bt;
  });

  const productLd = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: title,
    sku: product.asin,
    image: cheapestImage || undefined,
    offers: cheapest
      ? {
          '@type': 'Offer',
          price: (cheapestBase ?? 0).toFixed(2),
          priceCurrency: 'EUR',
          availability: 'https://schema.org/InStock',
          url: cheapest.affiliateUrl ?? undefined,
        }
      : undefined,
  };

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Helmet>
        <title>{`${title} — Cheapest Amazon price for Malta | PrezzReali`}</title>
        <meta
          name="description"
          content={`Compare ${title} prices across Amazon DE, IT, FR and ES. Find the cheapest option before you buy.`}
        />
        <meta property="og:title" content={`${title} — PrezzReali`} />
        {cheapestBase !== null && cheapestTld && (
          <meta property="og:description" content={`From €${cheapestBase.toFixed(2)} on Amazon.${cheapestTld}`} />
        )}
        {cheapestImage && <meta property="og:image" content={cheapestImage} />}
        <link rel="canonical" href={canonicalUrl} />
        <script type="application/ld+json">{JSON.stringify(productLd)}</script>
      </Helmet>

      <Header />

      <main id="main-content" tabIndex={-1} className="flex-1 py-8">
        <div className="container max-w-3xl">
          <h1 className="text-2xl md:text-3xl font-bold mb-6 break-words">{title}</h1>

          {cheapestImage && (
            <img
              src={cheapestImage}
              alt={title}
              width={320}
              height={320}
              loading="lazy"
              className="mb-6 mx-auto block max-w-full h-auto rounded-md"
              style={{ maxHeight: 320 }}
            />
          )}

          <p className="text-muted-foreground mb-6">
            {t('seoLanding.lede')}
          </p>

          <section className="rounded-lg border bg-card divide-y">
            {TRACKED.map((marketplace) => {
              const row = orderedPrices.find((p) => p.marketplace === marketplace);
              if (!row) {
                return (
                  <div key={marketplace} className="px-4 py-4 text-sm text-muted-foreground">
                    {MARKETPLACE_NAMES[marketplace]} — {t('seoLanding.noOffer')}
                  </div>
                );
              }
              const isCheapest = cheapest && row.marketplace === cheapest.marketplace;
              const tld = MARKETPLACE_DOMAINS[marketplace].replace('amazon.', '');
              const rowAgeHours = hoursSince(row.lastChecked);
              const rowStale = rowAgeHours !== null && rowAgeHours > 48;
              const hasLink = !!row.affiliateUrl && row.basePrice !== null;
              return (
                <div
                  key={marketplace}
                  className={cn(
                    'flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between',
                    isCheapest && 'bg-success/10 border-l-4 border-success',
                  )}
                  data-testid={`seo-row-${marketplace}`}
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-foreground">{MARKETPLACE_NAMES[marketplace]}</div>
                    <div className="text-xs text-muted-foreground mt-1">
                      {t('seoLanding.item')}: {formatPrice(row.basePrice, row.currency)} ·{' '}
                      {t('seoLanding.shipping')}: {formatPrice(row.shippingPrice, row.currency)}
                    </div>
                    <div
                      className={cn(
                        'text-xs mt-1',
                        rowStale ? 'text-warning' : 'text-muted-foreground',
                      )}
                      style={rowStale ? { color: 'var(--color-warning-text, hsl(var(--warning)))' } : undefined}
                    >
                      {rowAgeHours !== null
                        ? t('seoLanding.checkedHoursAgo', { hours: rowAgeHours })
                        : t('seoLanding.notCheckedYet')}
                    </div>
                  </div>
                  <div className="flex flex-col items-start sm:items-end gap-2">
                    <div className="text-lg font-bold">
                      {row.totalPrice !== null
                        ? formatPrice(row.totalPrice, row.currency)
                        : formatPrice(row.basePrice, row.currency)}
                    </div>
                    {hasLink && row.basePrice !== null ? (
                      <a
                        href={row.affiliateUrl!}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
                        data-testid={`seo-cta-${marketplace}`}
                      >
                        {t('seoLanding.cta', { tld, price: row.basePrice.toFixed(2) })}
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                      </a>
                    ) : (
                      <span className="text-xs text-muted-foreground">{t('seoLanding.noLink')}</span>
                    )}
                  </div>
                </div>
              );
            })}
          </section>

          {isStale && (
            <p
              className="mt-4 text-xs"
              style={{ color: 'var(--color-warning-text, hsl(var(--warning)))' }}
            >
              {t('seoLanding.staleWarning')}
            </p>
          )}

          <p className="text-xs text-muted-foreground mt-6">
            {t('seoLanding.disclaimer')}
          </p>
        </div>
      </main>

      <Footer />
    </div>
  );
};

export default SeoLanding;
