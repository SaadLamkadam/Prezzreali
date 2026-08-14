import { Marketplace, MARKETPLACE_FLAGS, MARKETPLACE_NAMES } from '@/types/product';
import { cn } from '@/lib/utils';

interface MarketplaceBadgeProps {
  marketplace: Marketplace;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export function MarketplaceBadge({ marketplace, size = 'md', className }: MarketplaceBadgeProps) {
  const sizeClasses = {
    sm: 'text-xs px-2 py-0.5',
    md: 'text-sm px-3 py-1',
    lg: 'text-base px-4 py-1.5',
  };

  return (
    <span className={cn(
      "inline-flex items-center gap-1.5 rounded-full bg-secondary font-medium",
      sizeClasses[size],
      className
    )}>
      <span className="text-lg">{MARKETPLACE_FLAGS[marketplace]}</span>
      <span className="text-secondary-foreground">{MARKETPLACE_NAMES[marketplace]}</span>
    </span>
  );
}
