import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { productsApi, statsApi } from '@/lib/api';
import { Product } from '@/types/product';
import { findCheapestAvailable, findPriceSpread, formatPrice, hasMaltaDelivery } from '@/lib/products/helpers';
import { useLocale } from '@/lib/i18n/LocaleContext';

// TRUTH_REGISTRY C4 / R-004: the "Updated hourly" footnote must reflect
// reality. If the worker has been silent past this threshold, we drop the
// claim and show a honest alternate.
const FRESH_FOOTNOTE_THRESHOLD_SECONDS = 60 * 60 * 2;

const LOCALE_BCP47: Record<string, string> = {
  en: 'en-GB',
  it: 'it-IT',
  mt: 'mt-MT',
  es: 'es-ES',
  fr: 'fr-FR',
  de: 'de-DE',
};

function formatCardAge(minutes: number | undefined | null): string | null {
  if (minutes === undefined || minutes === null) return null;
  if (minutes < 60) return `checked ${Math.round(minutes)}m ago`;
  const hours = Math.floor(minutes / 60);
  return `checked ${hours}h ago`;
}

export function HeroPriceComparison() {
  const { t, locale } = useLocale();
  const [products, setProducts] = useState<Product[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const { data: stats } = useQuery({
    queryKey: ['public-stats'],
    queryFn: () => statsApi.get(),
    refetchOnWindowFocus: false,
    staleTime: 60 * 1000,
    retry: 1,
  });

  useEffect(() => {
    const fetchProducts = async () => {
      try {
        const data = await productsApi.list({ limit: 3 });
        setProducts(data);
      } catch {
        setProducts([]);
      } finally {
        setIsLoading(false);
      }
    };

    fetchProducts();
  }, []);

  if (isLoading) {
    return <p className="label-eyebrow">{t('hero.examples.loading')}</p>;
  }

  if (products.length === 0) {
    return null;
  }

  const ageSeconds = stats?.lastRefreshAgeSeconds;
  const isFresh =
    typeof ageSeconds === 'number' && ageSeconds <= FRESH_FOOTNOTE_THRESHOLD_SECONDS;
  const footnoteCopy = isFresh
    ? t('hero.examples.footnote')
    : t('hero.examples.footnoteStale');

  const localeBcp47 = LOCALE_BCP47[locale] || 'en-GB';

  return (
    <div>
      <p className="label-eyebrow mb-5">{t('hero.examples.label')}</p>

      <ul className="divide-y divide-border/40">
        {products.slice(0, 3).map((product) => {
          const cheapest = findCheapestAvailable(product.prices);

          if (!cheapest || !hasMaltaDelivery(product)) return null;

          const spread = findPriceSpread(product.prices);
          const saving = spread && spread.savings >= 0.5 ? spread.savings : null;
          const cardAge = formatCardAge(cheapest.ageMinutes);

          return (
            <li key={product.asin} className="py-4 first:pt-0 last:pb-0">
              <Link
                to={`/compare?q=${encodeURIComponent(product.asin)}`}
                className="flex items-start justify-between gap-4 rounded-sm focus:outline-none focus:ring-2 focus:ring-primary/40 hover:text-foreground/70 group"
              >
                <div className="flex-1 min-w-0">
                  <p className="product-title text-sm text-foreground line-clamp-1">
                    {product.canonicalTitle}
                  </p>
                  {cardAge && (
                    <p className="text-xs text-muted-foreground/85 mt-0.5">{cardAge}</p>
                  )}
                </div>
                <div className="flex flex-col items-end flex-shrink-0 min-w-[5rem]">
                  <span className="price-display text-sm text-foreground whitespace-nowrap">
                    {formatPrice(cheapest.totalPrice, cheapest.currency, localeBcp47)}
                  </span>
                  {saving !== null ? (
                    <span className="text-xs text-success whitespace-nowrap">
                      save {formatPrice(saving, cheapest.currency, localeBcp47)}
                    </span>
                  ) : (
                    <span className="text-xs invisible" aria-hidden="true">—</span>
                  )}
                </div>
              </Link>
            </li>
          );
        })}
      </ul>

      <p className="label-eyebrow mt-6">{footnoteCopy}</p>
    </div>
  );
}
