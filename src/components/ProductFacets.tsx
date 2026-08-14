/**
 * Product Facets Component
 * 
 * Displays structured filtering facets for product attributes.
 * Uses extracted dimensions, not text search.
 * 
 * RULES:
 * - Facets are extracted, not guessed
 * - Each major facet = SEO-indexable URL
 * - Minor facets = noindex
 */

import { Link } from 'react-router-dom';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

export interface Facet {
  name: string;
  key: string;
  values: FacetValue[];
}

export interface FacetValue {
  label: string;
  value: string | number;
  count: number;
  selected?: boolean;
  url?: string;  // SEO-friendly URL for this facet
}

interface ProductFacetsProps {
  facets: Facet[];
  onFacetChange?: (key: string, value: string | number) => void;
  basePath?: string;
  className?: string;
}

export function ProductFacets({
  facets,
  onFacetChange,
  basePath = '',
  className,
}: ProductFacetsProps) {
  if (facets.length === 0) return null;

  return (
    <div className={cn('space-y-4', className)}>
      {facets.map((facet) => (
        <div key={facet.key} className="space-y-2">
          <h3 className="text-sm font-medium text-muted-foreground">
            {facet.name}
          </h3>
          <div className="flex flex-wrap gap-2">
            {facet.values.map((value) => {
              const isSelected = value.selected;
              
              // If has SEO URL, use Link
              if (value.url) {
                return (
                  <Link key={value.value} to={value.url}>
                    <Badge
                      variant={isSelected ? 'default' : 'outline'}
                      className={cn(
                        'cursor-pointer transition-colors',
                        !isSelected && 'hover:bg-muted'
                      )}
                    >
                      {value.label}
                      {value.count > 0 && (
                        <span className="ml-1 text-xs opacity-60">
                          ({value.count})
                        </span>
                      )}
                    </Badge>
                  </Link>
                );
              }
              
              // Otherwise use button
              return (
                <button
                  key={value.value}
                  type="button"
                  onClick={() => onFacetChange?.(facet.key, value.value)}
                >
                  <Badge
                    variant={isSelected ? 'default' : 'outline'}
                    className={cn(
                      'cursor-pointer transition-colors',
                      !isSelected && 'hover:bg-muted'
                    )}
                  >
                    {value.label}
                    {value.count > 0 && (
                      <span className="ml-1 text-xs opacity-60">
                        ({value.count})
                      </span>
                    )}
                  </Badge>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Generate facets from product attributes
 */
export function generateFacetsFromProducts(
  products: Array<{
    canonicalTitle: string;
    brand?: string | null;
    keyAttributes?: Record<string, unknown> | null;
  }>,
  currentFilters: Record<string, string | number> = {}
): Facet[] {
  const sizeCounts = new Map<number, number>();
  const chipCounts = new Map<string, number>();
  const storageCounts = new Map<number, number>();
  const brandCounts = new Map<string, number>();

  for (const product of products) {
    // Extract size from title
    const sizeMatch = product.canonicalTitle.match(/(\d{1,2})[""']?\s*(?:inch|zoll)?/i);
    if (sizeMatch) {
      const size = parseInt(sizeMatch[1], 10);
      if (size >= 10 && size <= 17) {
        sizeCounts.set(size, (sizeCounts.get(size) || 0) + 1);
      }
    }

    // Extract chip (M1, M2, M3, etc.)
    const chipMatch = product.canonicalTitle.match(/\b(M[1-9](?:\s*(?:Pro|Max|Ultra))?)\b/i);
    if (chipMatch) {
      const chip = chipMatch[1].toUpperCase().replace(/\s+/g, ' ');
      chipCounts.set(chip, (chipCounts.get(chip) || 0) + 1);
    }

    // Extract storage
    const storageMatch = product.canonicalTitle.match(/(\d+)\s*(?:GB|TB)/i);
    if (storageMatch) {
      let storage = parseInt(storageMatch[1], 10);
      if (product.canonicalTitle.toLowerCase().includes('tb')) {
        storage *= 1024;
      }
      if (storage >= 128) {
        storageCounts.set(storage, (storageCounts.get(storage) || 0) + 1);
      }
    }

    // Brand
    if (product.brand) {
      brandCounts.set(product.brand, (brandCounts.get(product.brand) || 0) + 1);
    }
  }

  const facets: Facet[] = [];

  // Screen size facet (major - indexable)
  if (sizeCounts.size > 1) {
    facets.push({
      name: 'Screen Size',
      key: 'screenSize',
      values: Array.from(sizeCounts.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([size, count]) => ({
          label: `${size}"`,
          value: size,
          count,
          selected: currentFilters.screenSize === size,
          url: `/products/screen-${size}-inch`,  // SEO URL
        })),
    });
  }

  // Chip facet (major - indexable)
  if (chipCounts.size > 1) {
    facets.push({
      name: 'Chip',
      key: 'chip',
      values: Array.from(chipCounts.entries())
        .sort()
        .map(([chip, count]) => ({
          label: chip,
          value: chip.toLowerCase().replace(/\s+/g, '-'),
          count,
          selected: currentFilters.chip === chip.toLowerCase().replace(/\s+/g, '-'),
          url: `/products/chip-${chip.toLowerCase().replace(/\s+/g, '-')}`,
        })),
    });
  }

  // Storage facet (minor - no URL, just filter)
  if (storageCounts.size > 1) {
    facets.push({
      name: 'Storage',
      key: 'storageGB',
      values: Array.from(storageCounts.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([gb, count]) => ({
          label: gb >= 1024 ? `${gb / 1024}TB` : `${gb}GB`,
          value: gb,
          count,
          selected: currentFilters.storageGB === gb,
        })),
    });
  }

  // Brand facet (minor)
  if (brandCounts.size > 1) {
    facets.push({
      name: 'Brand',
      key: 'brand',
      values: Array.from(brandCounts.entries())
        .sort((a, b) => b[1] - a[1])  // Sort by count
        .slice(0, 10)  // Limit to top 10
        .map(([brand, count]) => ({
          label: brand,
          value: brand.toLowerCase(),
          count,
          selected: currentFilters.brand === brand.toLowerCase(),
        })),
    });
  }

  return facets;
}
