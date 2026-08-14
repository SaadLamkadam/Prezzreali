import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const TRENDING_SEARCHES = [
  'AirPods Pro',
  'PlayStation 5',
  'Dyson V15',
  'Samsung S24',
  'Nespresso Vertuo',
  'Kindle Paperwhite',
  'Garmin Forerunner',
  'Braun Series 9',
];

interface TrendingPillsProps {
  className?: string;
}

export function TrendingPills({ className }: TrendingPillsProps) {
  const navigate = useNavigate();

  const { data: hotQueries } = useQuery<string[]>({
    queryKey: ['hot-queries'],
    queryFn: () =>
      fetch('/api/search/hot-queries')
        .then((r) => r.json())
        .then((d) => d.queries || []),
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });

  const terms = (hotQueries && hotQueries.length >= 4 ? hotQueries : TRENDING_SEARCHES).slice(0, 6);

  const handlePick = (term: string) => {
    navigate(`/compare?q=${encodeURIComponent(term)}`);
  };

  return (
    <div className={cn('', className)}>
      <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-2">
        Popular searches
      </p>
      <div className="flex gap-2 overflow-x-auto md:flex-wrap [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
        {terms.map((term) => (
          <Button
            key={term}
            type="button"
            variant="outline"
            size="sm"
            onClick={() => handlePick(term)}
            className="flex-shrink-0 whitespace-nowrap"
          >
            {term}
          </Button>
        ))}
      </div>
    </div>
  );
}
