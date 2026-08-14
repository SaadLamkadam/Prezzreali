import { useMemo } from 'react';
import { Product } from '@/types/product';
import { SearchFilters } from '@/types/filters';
import { findCheapestAvailable, hasMaltaDelivery } from '@/lib/products/helpers';

function hasUsableBasePrice(product: Product): boolean {
  return product.prices.some(
    (pr) => typeof pr.basePrice === 'number' && pr.basePrice > 0,
  );
}

export function useFilteredProducts(products: Product[], filters: SearchFilters): Product[] {
  return useMemo(() => {
    // V1: only show products with at least one real base price already in the
    // catalog. Products marked needsHydration have no price yet — showing them
    // creates empty cards that confuse users and erodes trust.
    let filtered = products.filter(hasUsableBasePrice);

    // Marketplace filter
    if (filters.marketplaces && filters.marketplaces.length > 0) {
      filtered = filtered.filter(p =>
        p.prices.some(pr => filters.marketplaces!.includes(pr.marketplace))
      );
    }

    // Condition filter — `undefined` means "no filter" (every condition allowed).
    // The catalog stores `condition: 'new'` by default, but legacy rows may
    // have an undefined value; treat those as 'new' for filtering so they
    // never silently disappear from a default-conditions view.
    if (filters.conditions && filters.conditions.length > 0) {
      const allowed = new Set(filters.conditions);
      filtered = filtered.filter(p => allowed.has(p.condition ?? 'new'));
    }

    // In stock only — must have at least one row that *can* be delivered to
    // Malta. `no_malta_shipping` is explicitly excluded: those rows exist for
    // price transparency only ("here's what it costs in Italy, but it won't
    // ship here"). Letting them satisfy "in stock" was a small but persistent
    // lie — a query like "flip flops" would surface a card whose every
    // marketplace was Malta-blocked, dressed up as available.
    if (filters.inStockOnly) {
      filtered = filtered.filter(p =>
        p.prices.some(pr =>
          pr.availabilityStatus !== 'hard_unavailable' &&
          pr.availabilityStatus !== 'not_sold_here' &&
          pr.availabilityStatus !== 'no_malta_shipping'
        )
      );
    }

    // Malta confirmed delivery only
    if (filters.maltaConfirmedOnly) {
      filtered = filtered.filter(p => hasMaltaDelivery(p));
    }

    // Free shipping to Malta only — confirmed-only.
    //
    // Pattern D in the hydrator can label a row €0 because Amazon didn't
    // print a shipping line at all. That's a soft inference, not an
    // Amazon-stated free promise. Surfacing inferred rows under a "Free
    // shipping" filter would lie about what Amazon committed to, so we
    // require shippingPriceSource === 'confirmed'. Unhydrated rows are
    // excluded for the same honesty reason.
    if (filters.freeShippingOnly) {
      filtered = filtered.filter(p =>
        p.prices.some(pr =>
          pr.availabilityStatus === 'available' &&
          !pr.needsHydration &&
          pr.shippingPrice === 0 &&
          pr.shippingPriceSource === 'confirmed'
        )
      );
    }

    // (Prime-only filter removed: the scraper does not yet emit a per-row
    // Prime flag, and silently doing nothing when the toggle was on was
    // dishonest. Reintroduce once `MarketplacePrice.isPrime` is real.)

    // Sort
    const sorted = [...filtered];
    sorted.sort((a, b) => {
      // Primary: rank fully confirmed totals above estimated/partial quotes
      const cheapestA = findCheapestAvailable(a.prices);
      const cheapestB = findCheapestAvailable(b.prices);

      const aIsPartial = cheapestA?.isPartialQuote ?? false;
      const bIsPartial = cheapestB?.isPartialQuote ?? false;

      if (aIsPartial !== bIsPartial) {
        return aIsPartial ? 1 : -1; // Confirmed first
      }

      // Secondary: sort by selected strategy
      switch (filters.sort) {
        case 'best-deal': {
          if (!cheapestA) return 1;
          if (!cheapestB) return -1;
          return (cheapestA.totalPrice || 0) - (cheapestB.totalPrice || 0);
        }
        case 'lowest-total': {
          const totalA = Math.min(...a.prices.map(p => p.totalPrice || Infinity));
          const totalB = Math.min(...b.prices.map(p => p.totalPrice || Infinity));
          return totalA - totalB;
        }
        case 'lowest-item-price': {
          const priceA = Math.min(...a.prices.map(p => p.basePrice || Infinity));
          const priceB = Math.min(...b.prices.map(p => p.basePrice || Infinity));
          return priceA - priceB;
        }
        case 'malta_first': {
          const aMalta = hasMaltaDelivery(a) ? 0 : 1;
          const bMalta = hasMaltaDelivery(b) ? 0 : 1;
          if (aMalta !== bMalta) return aMalta - bMalta;
          const priceA2 = Math.min(...a.prices.map(p => p.basePrice || Infinity));
          const priceB2 = Math.min(...b.prices.map(p => p.basePrice || Infinity));
          return priceA2 - priceB2;
        }
        case 'newest': {
          const idA = a.id || '';
          const idB = b.id || '';
          return idB.localeCompare(idA);
        }
        case 'freshest-verified':
        default: {
          const lastA = Math.max(...a.prices.map(p => new Date(p.lastChecked).getTime()));
          const lastB = Math.max(...b.prices.map(p => new Date(p.lastChecked).getTime()));
          return lastB - lastA;
        }
      }
    });

    return sorted;
  }, [products, filters]);
}
