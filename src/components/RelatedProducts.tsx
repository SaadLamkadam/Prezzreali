import { useRelatedProducts } from '@/hooks/useProducts';
import { CompactOfferCard } from '@/components/CompactOfferCard';

interface RelatedProductsProps {
  currentAsin: string;
}

export function RelatedProducts({ currentAsin }: RelatedProductsProps) {
  const { data, isLoading } = useRelatedProducts(currentAsin);

  if (isLoading) {
    return (
      <section className="mt-8">
        <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-3">
          You might also compare
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="animate-pulse rounded-lg border border-border bg-card overflow-hidden">
              <div className="h-[104px] bg-muted" />
              <div className="p-3 space-y-1.5">
                <div className="h-3.5 bg-muted rounded w-3/4" />
                <div className="h-3.5 bg-muted rounded w-1/2" />
                <div className="h-5 bg-muted rounded w-2/3" />
              </div>
            </div>
          ))}
        </div>
      </section>
    );
  }

  const related = data?.related ?? [];
  if (related.length === 0) return null;

  return (
    <section className="mt-8">
      <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-3">
        You might also compare
      </h2>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {related.map((product) => (
          <CompactOfferCard
            key={product.asin}
            product={product}
            isBiggestSavings={false}
          />
        ))}
      </div>
    </section>
  );
}
