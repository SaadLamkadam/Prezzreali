import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/**
 * "Shop by category" browse row — a discovery entry point into the catalog's
 * breadth (refills, supplements, electronics, books, fashion). Distinct from
 * TrendingPills, which surfaces popular *search terms*. Each chip runs a
 * catalog search, so results improve as the crawler fills each category.
 *
 * Plain text chips only — no decorative icons (Visual Simplicity Rule).
 */
// Queries are anchored to brands/terms that actually appear in product titles
// (catalog search is title-based), so a chip always lands on populated results
// rather than a near-empty page.
const CATEGORIES: { label: string; q: string }[] = [
  { label: 'AirPods', q: 'airpods' },
  { label: 'Nespresso', q: 'nespresso' },
  { label: 'Supplements', q: 'creatine' },
  { label: 'Headphones', q: 'headphones' },
  { label: 'Samsung', q: 'samsung' },
  { label: 'Laptops', q: 'laptop' },
  { label: 'Dyson', q: 'dyson' },
  { label: 'Smart home', q: 'echo' },
  { label: 'LEGO', q: 'lego' },
  { label: 'Skincare', q: 'cerave' },
];

interface CategoryChipsProps {
  className?: string;
}

export function CategoryChips({ className }: CategoryChipsProps) {
  const navigate = useNavigate();

  return (
    <section className={cn('container py-6', className)} aria-labelledby="browse-categories-heading">
      <h2
        id="browse-categories-heading"
        className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-3"
      >
        Shop by category
      </h2>
      <div className="flex gap-2 overflow-x-auto md:flex-wrap [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
        {CATEGORIES.map(({ label, q }) => (
          <Button
            key={label}
            type="button"
            variant="outline"
            size="sm"
            onClick={() => navigate(`/compare?q=${encodeURIComponent(q)}`)}
            className="flex-shrink-0 whitespace-nowrap"
          >
            {label}
          </Button>
        ))}
      </div>
    </section>
  );
}
