import { useNavigate } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import { SEOHead } from '@/components/SEOHead';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SearchBar } from '@/components/SearchBar';
import { TrendingPills } from '@/components/TrendingPills';
import { CategoryChips } from '@/components/CategoryChips';
import { CustomFeatureCard, MaltaVerifiedIcon, FourMarketsIcon, LowestPriceIcon, BuiltForMaltaIcon } from '@/components/CustomFeatureCard';
import { FeaturedDeals } from '@/components/FeaturedDeals';
import { HeroPriceComparison } from '@/components/HeroPriceComparison';
import { HeroStats } from '@/components/HeroStats';
import { SearchSuggestions } from '@/components/SearchSuggestions';
import { JsonLd } from '@/components/JsonLd';
import { organizationLd, websiteLd, faqLd, howToLd } from '@/lib/seo/jsonld';
import { useLocale } from '@/lib/i18n/LocaleContext';
import type { TranslationKey } from '@/lib/i18n/dictionary';
import { umami } from '@/lib/umami';

const featureKeys: { titleKey: TranslationKey; bodyKey: TranslationKey; icon: JSX.Element }[] = [
  { titleKey: 'features.fourMarkets.title', bodyKey: 'features.fourMarkets.body', icon: <MaltaVerifiedIcon /> },
  { titleKey: 'features.fourStores.title', bodyKey: 'features.fourStores.body', icon: <FourMarketsIcon /> },
  { titleKey: 'features.cheapestWins.title', bodyKey: 'features.cheapestWins.body', icon: <LowestPriceIcon /> },
  { titleKey: 'features.forMalta.title', bodyKey: 'features.forMalta.body', icon: <BuiltForMaltaIcon /> },
];

const Index = () => {
  const navigate = useNavigate();
  const { t } = useLocale();

  const handleSearch = (query: string) => {
    umami.search(query);
    navigate(`/compare?q=${encodeURIComponent(query)}`);
  };

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <SEOHead
        title="PrezzReali — Compare Amazon EU prices delivered to Malta"
        description="Search a product or paste an Amazon link. PrezzReali checks available offers from Amazon DE, IT, FR and ES, including delivery when we can verify it."
        canonicalUrl="https://prezzreali.mt/"
      />
      <JsonLd id="ld-org" data={organizationLd()} />
      <JsonLd id="ld-website" data={websiteLd()} />
      <JsonLd id="ld-faq" data={faqLd()} />
      <JsonLd id="ld-howto" data={howToLd()} />
      <Header />

      <main id="main-content" tabIndex={-1} className="flex-1">
        {/* Hero */}
        <section className="relative overflow-hidden border-b border-border/30">
          <div className="container relative pt-10 pb-12 lg:pt-16 lg:pb-20">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">

              {/* Left: headline + subtitle + search + chips (the conversion path) */}
              <div className="lg:col-span-8 animate-fade-in">

                {/* Mobile trust anchor — fills the personality role the mascot plays on desktop */}
                <div className="flex items-center gap-2 mb-4 lg:hidden">
                  <span className="text-base" aria-hidden="true">🇲🇹</span>
                  <span className="label-eyebrow">No registration · Free · Delivery labels when verified</span>
                </div>

                <h1
                  className="text-foreground leading-[1.05] mb-5"
                  style={{
                    fontFamily: 'var(--font-sans)',
                    fontWeight: 600,
                    letterSpacing: '-0.02em',
                    fontSize: 'clamp(1.75rem, 3.2vw, 2.5rem)',
                  }}
                >
                  {t('hero.title.before')}{' '}
                  <span style={{ fontWeight: 700, color: 'hsl(var(--primary))' }}>{t('hero.title.emphasis')}</span>
                  {t('hero.title.after')}
                </h1>
                <p className="text-base lg:text-lg text-muted-foreground leading-relaxed max-w-xl mb-6">
                  {t('hero.subtitle')}
                </p>

                <HeroStats />

                <div className="max-w-2xl mt-6">
                  <SearchBar onSearch={handleSearch} className="w-full" />
                </div>

                <TrendingPills className="mt-3 max-w-2xl" />

                <p className="text-xs text-muted-foreground mt-1 max-w-2xl">
                  Free · No account · Prices include delivery to Malta when verified
                </p>

                {/* Keyword suggestions — reduced to 4 to cut decision noise */}
                <SearchSuggestions className="mt-4 max-w-2xl" count={4} />

                <div className="mt-5 max-w-2xl">
                  <HeroPriceComparison />
                </div>
              </div>

              {/* Right: mascot as side accent (decorative, smaller) */}
              <div className="lg:col-span-4 hidden lg:block relative animate-fade-in" style={{ animationDelay: '120ms' }}>
                <img
                  src="/prezzreali-mascot-hero.png"
                  alt=""
                  aria-hidden="true"
                  className="w-44 lg:w-52 xl:w-60 h-auto mx-auto pointer-events-none select-none"
                  style={{ colorScheme: 'light' }}
                />
              </div>
            </div>
          </div>
          {/* Scroll invitation — draws eye to offers below */}
          <div className="container pb-6 flex justify-center">
            <button
              type="button"
              onClick={() => document.getElementById('featured-deals')?.scrollIntoView({ behavior: 'smooth' })}
              className="flex flex-col items-center gap-1 text-muted-foreground/40 hover:text-muted-foreground/85 transition-colors cursor-pointer rounded-sm focus:outline-none focus:ring-2 focus:ring-primary/30 focus:ring-offset-2"
              aria-label="See offers below"
            >
              <span className="label-eyebrow">Offers below</span>
              <ChevronDown className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </section>

        {/* Shop by category — discovery entry point into the catalog breadth */}
        <CategoryChips className="border-b border-border/20" />

        {/* How It Works + Trust Section — trust before deals */}
        <section className="py-16 lg:py-24 border-b border-border/20">
          <div className="container">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-12 lg:gap-20">

              {/* Left Column: Trust & Transparency (Narrow Rail) */}
              <div className="pt-2 animate-fade-in">
                <h2 className="text-2xl lg:text-3xl font-bold text-foreground mb-4" style={{ fontFamily: 'var(--font-sans)', letterSpacing: '-0.02em' }}>
                  {t('how.title')}
                </h2>
                <div className="space-y-4 text-sm text-muted-foreground">
                  <p>{t('how.body.1')}</p>
                  <p>{t('how.body.2')}</p>
                  <p>{t('how.body.3')}</p>
                </div>
              </div>

              {/* Right Column: Features (Broader Grid) */}
              <div className="lg:col-span-2 animate-fade-in" style={{ animationDelay: '100ms' }}>
                <div className="grid md:grid-cols-2 gap-5">
                  {featureKeys.map((feature, index) => (
                    <CustomFeatureCard
                      key={feature.titleKey}
                      icon={feature.icon}
                      title={t(feature.titleKey)}
                      description={t(feature.bodyKey)}
                      className="animate-fade-in"
                      style={{ animationDelay: `${200 + index * 50}ms` } as React.CSSProperties}
                    />
                  ))}
                </div>
              </div>

            </div>
          </div>
        </section>

        <section id="featured-deals">
          <FeaturedDeals />
        </section>
      </main>

      <Footer />
    </div>
  );
};

export default Index;
