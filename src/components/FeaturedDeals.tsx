import { useMemo, useState, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CheckCircle2,
  Search,
  Gamepad2,
  Smartphone,
  Laptop,
  Headphones,
  UtensilsCrossed,
  Camera,
  Watch,
  Home,
  Shirt,
  Dumbbell,
  Heart,
  BookOpen,
  Baby,
  PawPrint,
  Printer,
  Tablet,
  Cpu,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from '@/components/ui/pagination';
import { findCheapestAvailable, findPriceSpread } from '@/lib/products/helpers';
import { useProducts } from '@/hooks/useProducts';
import type { MarketplacePrice, Product } from '@/types/product';
import { useLocale } from '@/lib/i18n/LocaleContext';
import { CompactOfferCard } from '@/components/CompactOfferCard';

// Curated tabs derived from product titles — more granular than broad ProductCategory
type VirtualTab = 'All' | 'Laptops' | 'Phones' | 'Headphones' | 'Gaming' | 'Tablets' | 'Cameras' | 'Watches' | 'Smart Home' | 'Kitchen' | 'Computers' | 'Beauty' | 'Pets';

interface VirtualTabDef {
  value: VirtualTab;
  label: string;
  icon: LucideIcon;
  match: RegExp;
}

const VIRTUAL_TABS: VirtualTabDef[] = [
  { value: 'Laptops',    label: 'Laptops',     icon: Laptop,     match: /laptop|notebook|chromebook|macbook/i },
  { value: 'Phones',     label: 'Phones',      icon: Smartphone, match: /\bphone\b|iphone|galaxy\s*s\d|smartphone|redmi|pixel\s*\d|oneplus/i },
  { value: 'Headphones', label: 'Audio',       icon: Headphones, match: /headphone|earphone|earbud|airpod|headset|speaker|soundbar/i },
  { value: 'Gaming',     label: 'Gaming',      icon: Gamepad2,   match: /gaming|playstation|xbox|nintendo|controller|rtx|gpu\b|graphics card/i },
  { value: 'Tablets',    label: 'Tablets',     icon: Tablet,     match: /\btablet\b|ipad|\bipad\b|kindle|e-reader|ereader/i },
  { value: 'Cameras',    label: 'Cameras',     icon: Camera,     match: /camera|dslr|mirrorless|gopro|dashcam|webcam/i },
  { value: 'Watches',    label: 'Watches',     icon: Watch,      match: /\bwatch\b|smartwatch|fitness tracker|garmin|fitbit/i },
  { value: 'Smart Home', label: 'Smart Home',  icon: Home,       match: /alexa|echo dot|smart.*home|ring.*doorbell|nest|chromecast|smart.*plug|smart.*bulb|robot.*vacuum|roomba/i },
  { value: 'Kitchen',    label: 'Kitchen',     icon: UtensilsCrossed, match: /air fryer|coffee.*maker|blender|instant pot|microwave|kettle|toaster|dishwasher/i },
  { value: 'Computers',  label: 'Computers',   icon: Cpu,        match: /\bpc\b|desktop|processor|ram\b|ssd\b|motherboard|monitor/i },
  { value: 'Beauty',     label: 'Beauty',      icon: Sparkles,   match: /perfume|cologne|moisturiser|moisturizer|serum|lipstick|mascara|foundation|skincare|shampoo|conditioner|hair.*dryer|straightener|epilator|electric.*razor|beard.*trimmer/i },
  { value: 'Pets',       label: 'Pets',        icon: PawPrint,   match: /\bdog\b|\bcat\b|pet food|pet.*bed|pet.*collar|kibble|litter|aquarium|bird.*cage|hamster|rabbit/i },
];

function matchVirtualTab(product: Product): VirtualTab | null {
  const title = (product.canonicalTitle ?? (product as unknown as { title?: string }).title ?? '').toLowerCase();
  for (const tab of VIRTUAL_TABS) {
    if (tab.match.test(title)) return tab.value;
  }
  return null;
}

const LOCALE_BCP47: Record<string, string> = {
  en: 'en-GB', it: 'it-IT', mt: 'mt-MT', es: 'es-ES', fr: 'fr-FR', de: 'de-DE',
};

// V1: base-price only — confirmed shipping not required
function isUsableV1Offer(price: MarketplacePrice): boolean {
  return (
    (price.availabilityStatus === 'available' || price.availabilityStatus === 'restricted') &&
    price.needsHydration !== true &&
    typeof price.basePrice === 'number' &&
    price.basePrice > 0
  );
}

const BROWSE_CATEGORIES: Array<{ icon: LucideIcon; label: string; query: string }> = [
  { icon: Gamepad2,        label: 'Gaming',    query: 'gaming console controller' },
  { icon: Smartphone,      label: 'Phones',    query: 'smartphone' },
  { icon: Laptop,          label: 'Laptops',   query: 'laptop' },
  { icon: Headphones,      label: 'Audio',     query: 'headphones earbuds' },
  { icon: UtensilsCrossed, label: 'Kitchen',   query: 'kitchen appliance air fryer' },
  { icon: Camera,          label: 'Cameras',   query: 'camera' },
  { icon: Watch,           label: 'Watches',   query: 'smartwatch fitness tracker' },
  { icon: Home,            label: 'Home',      query: 'vacuum cleaner home appliance' },
  { icon: Shirt,           label: 'Clothing',  query: 'jacket hoodie running shoes' },
  { icon: Dumbbell,        label: 'Sports',    query: 'gym fitness yoga dumbbell' },
  { icon: Heart,           label: 'Health',    query: 'health vitamin supplement' },
  { icon: BookOpen,        label: 'Books',     query: 'novel cookbook textbook' },
  { icon: Baby,            label: 'Baby',      query: 'baby stroller car seat' },
  { icon: PawPrint,        label: 'Pets',      query: 'dog cat pet food collar' },
  { icon: Printer,         label: 'Office',    query: 'printer office chair desk' },
];

function CategoryBrowseGrid() {
  const { t } = useLocale();
  const navigate = useNavigate();
  return (
    <div>
      <h3 className="text-base font-semibold text-foreground mb-1">
        Browse by category
      </h3>
      <p className="text-sm text-muted-foreground mb-4">
        {t('deals.browseDescription')}
      </p>
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
        {BROWSE_CATEGORIES.map(({ icon: Icon, label, query }) => (
          <button
            key={label}
            type="button"
            onClick={() => navigate(`/compare?q=${encodeURIComponent(query)}`)}
            className="flex items-center gap-3 rounded-lg border border-border bg-card px-4 py-3 text-left hover:border-primary/50 hover:bg-accent transition-colors cursor-pointer"
          >
            <Icon className="h-5 w-5 text-muted-foreground flex-shrink-0" aria-hidden="true" />
            <span className="text-sm font-medium text-foreground">{label}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function FeaturedDealsError() {
  const { t } = useLocale();
  return (
    <div className="rounded-lg border border-dashed border-border bg-card p-8 text-center max-w-2xl mx-auto">
      <Search className="h-8 w-8 text-muted-foreground mx-auto mb-3" />
      <h3 className="font-semibold text-foreground mb-1">
        {t('deals.errorTitle')}
      </h3>
      <p className="text-sm text-muted-foreground">
        {t('deals.errorDescription')}
      </p>
    </div>
  );
}

export function FeaturedDeals() {
  const { t, locale } = useLocale();
  const localeBcp47 = LOCALE_BCP47[locale] || 'en-GB';
  const { data: products = [], isLoading, isError } = useProducts({ deals: true, limit: 24 });
  const [tab, setTab] = useState<VirtualTab>('All');
  const [page, setPage] = useState(0);
  const ITEMS_PER_PAGE = 12;

  const handleTabChange = useCallback((v: string) => {
    setTab(v as VirtualTab);
    setPage(0);
  }, []);

  const dealsWithMeta = useMemo(() => {
    return products
      .map((product) => {
        const confirmedPrices = product.prices.filter(isUsableV1Offer);
        return {
          product: { ...product, prices: confirmedPrices },
          best: findCheapestAvailable(confirmedPrices),
          spread: findPriceSpread(confirmedPrices),
          virtualTab: matchVirtualTab(product),
        };
      })
      .filter((d) => d.best !== null);
  }, [products]);

  const biggestSavingsAsin = useMemo(() => {
    const withSavings = dealsWithMeta
      .filter((d) => d.spread && d.spread.savings >= 5)
      .sort((a, b) => (b.spread!.savings - a.spread!.savings));
    return withSavings[0]?.product.asin;
  }, [dealsWithMeta]);

  // Only show tabs that have at least one product matching them
  const activeVirtualTabs = useMemo(() => {
    const populated = new Set(dealsWithMeta.map((d) => d.virtualTab).filter(Boolean));
    return VIRTUAL_TABS.filter((t) => populated.has(t.value));
  }, [dealsWithMeta]);

  const filtered = tab === 'All'
    ? dealsWithMeta
    : dealsWithMeta.filter((d) => d.virtualTab === tab);

  const totalPages = Math.ceil(filtered.length / ITEMS_PER_PAGE);
  const paginated = filtered.slice(page * ITEMS_PER_PAGE, (page + 1) * ITEMS_PER_PAGE);

  return (
    <section className="py-10 lg:py-12 bg-secondary/20 border-y border-border/20">
      <div className="container">
        <div className="mb-2 inline-flex items-center gap-1.5 rounded bg-success/10 px-2.5 py-1 text-xs font-medium text-success">
          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
          <span>{t('deals.badge')}</span>
        </div>
        <div className="flex items-end justify-between mb-3 flex-wrap gap-3">
          <div>
            <h2 className="text-2xl md:text-[32px] md:leading-tight font-bold text-foreground">
              {t('deals.title')}
            </h2>
            <p className="text-sm md:text-base text-muted-foreground mt-1">
              {t('deals.subtitle')}
            </p>
          </div>
        </div>

        {isLoading ? (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5 gap-3">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="bg-card rounded-lg border border-border overflow-hidden animate-pulse">
                <div className="h-[104px] bg-muted" />
                <div className="p-3 space-y-1.5">
                  <div className="h-3.5 bg-muted rounded w-3/4" />
                  <div className="h-3.5 bg-muted rounded w-1/2" />
                  <div className="h-5 bg-muted rounded w-2/3" />
                  <div className="h-8 bg-muted rounded w-full mt-1" />
                </div>
              </div>
            ))}
          </div>
        ) : isError ? (
          <FeaturedDealsError />
        ) : dealsWithMeta.length === 0 ? (
          <CategoryBrowseGrid />
        ) : (
          <>
            <Tabs value={tab} onValueChange={handleTabChange} className="mb-4">
              <div className="overflow-x-auto -mx-1 px-1">
                <TabsList className="flex h-9 w-max min-w-0 gap-1 rounded-full border-border/40 bg-background/70 p-1">
                  <TabsTrigger value="All" className="h-7 rounded-full px-3 py-0 text-xs">
                    {t('deals.tabAll')}
                  </TabsTrigger>
                  {activeVirtualTabs.map(({ value, label, icon: Icon }) => (
                    <TabsTrigger key={value} value={value} className="h-7 rounded-full px-3 py-0 text-xs flex items-center gap-1.5">
                      <Icon className="h-3 w-3" aria-hidden="true" />
                      {label}
                    </TabsTrigger>
                  ))}
                </TabsList>
              </div>
            </Tabs>

            {filtered.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-8">
                {t('deals.categoryEmpty')}
              </p>
            ) : (
              <>
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-5 gap-3">
                  {paginated.map(({ product, best }) => {
                    if (!best) return null;
                    const isBiggestSavings = product.asin === biggestSavingsAsin;

                    return (
                      <CompactOfferCard
                        key={product.asin}
                        product={product}
                        isBiggestSavings={isBiggestSavings}
                      />
                    );
                  })}
                </div>

                {totalPages > 1 && (
                  <Pagination className="mt-6">
                    <PaginationContent>
                      <PaginationItem>
                        <PaginationPrevious
                          href="#"
                          aria-disabled={page === 0}
                          onClick={(e) => { e.preventDefault(); if (page > 0) setPage(page - 1); }}
                          className={page === 0 ? 'pointer-events-none opacity-40' : ''}
                        />
                      </PaginationItem>
                      {Array.from({ length: totalPages }, (_, i) => (
                        <PaginationItem key={i}>
                          <PaginationLink
                            href="#"
                            isActive={i === page}
                            onClick={(e) => { e.preventDefault(); setPage(i); }}
                          >
                            {i + 1}
                          </PaginationLink>
                        </PaginationItem>
                      ))}
                      <PaginationItem>
                        <PaginationNext
                          href="#"
                          aria-disabled={page === totalPages - 1}
                          onClick={(e) => { e.preventDefault(); if (page < totalPages - 1) setPage(page + 1); }}
                          className={page === totalPages - 1 ? 'pointer-events-none opacity-40' : ''}
                        />
                      </PaginationItem>
                    </PaginationContent>
                  </Pagination>
                )}
              </>
            )}

            <div className="mt-10 pt-8 border-t border-border/30">
              <CategoryBrowseGrid />
            </div>
          </>
        )}
      </div>
    </section>
  );
}
