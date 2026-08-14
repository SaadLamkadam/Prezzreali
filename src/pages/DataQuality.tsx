/**
 * /about/data-quality — public trust page.
 *
 * The single most important read page on the site post-S10. It backs
 * the homepage trust line and is the credibility moat: a public,
 * always-current report that says "we measure every click against
 * Amazon's real prices, here is what the last 30 days look like".
 *
 * Renders evidence-of-measurement copy at any sample size. When/if a
 * matchRate ever lands (post-survey-loop), the headline flips from
 * "we measure" to "we measured X%". Until then, the page leans on:
 *   - Total measured clicks
 *   - Cache-age-at-click distribution (closest available proxy)
 *   - Inferred-free-shipping rate (the "could-be-wrong" surface)
 *   - Per-marketplace click split
 *
 * Honesty rule: the page never claims a number it can't back from
 * data_quality_daily. If the endpoint returns null fields, the page
 * shows "—" or hides the relevant section.
 */

import { useQuery } from '@tanstack/react-query';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SEOHead } from '@/components/SEOHead';
import { dataQualityApi, type DataQualitySummary, type CatalogStats } from '@/lib/api';
import { useLocale } from '@/lib/i18n/LocaleContext';
import { cn } from '@/lib/utils';

const AGE_BUCKET_LABEL: Record<keyof DataQualitySummary['cacheAgeAtClick'], string> = {
  under_1m: '< 1 min',
  under_5m: '1–5 min',
  under_15m: '5–15 min',
  under_30m: '15–30 min',
  under_1h: '30–60 min',
  over_1h: '> 1 h',
};

function formatPct(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return '—';
  return `${(n * 100).toFixed(1)}%`;
}

function formatNumber(n: number, locale: string): string {
  try {
    return new Intl.NumberFormat(locale).format(n);
  } catch {
    return String(n);
  }
}

function formatRelative(iso: string | null): string {
  if (!iso) return '—';
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '—';
  const diff = Date.now() - t;
  if (diff < 0) return 'just now';
  const m = Math.floor(diff / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}

const DataQuality = () => {
  const { t, locale } = useLocale();
  const localeBcp47 = locale === 'en' ? 'en-GB' : locale;

  const { data, isLoading, isError } = useQuery({
    queryKey: ['data-quality-30d'],
    queryFn: () => dataQualityApi.last30Days(30),
    staleTime: 60 * 1000,
    refetchOnWindowFocus: false,
    retry: 1,
  });

  const { data: catalog } = useQuery<CatalogStats>({
    queryKey: ['catalog-stats'],
    queryFn: () => dataQualityApi.catalogStats(),
    staleTime: 60 * 1000,
    refetchOnWindowFocus: false,
    retry: 1,
  });

  const headline = data?.matchRate !== null && data?.matchRate !== undefined
    ? `${formatPct(data.matchRate)} of clicks matched Amazon checkout in the last ${data.days} days.`
    : 'We measure every click against Amazon checkout. Here is what the last 30 days look like.';

  const totalClicks = data?.totalClicks ?? 0;
  const ageBuckets = data?.cacheAgeAtClick;
  const ageTotal = ageBuckets
    ? Object.values(ageBuckets).reduce((a, b) => a + b, 0)
    : 0;

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <SEOHead
        title="Data quality — PrezzReali"
        description="Public 30-day report: every click measured against Amazon checkout. The credibility moat for Malta price comparison."
        canonicalUrl="https://prezzreali.mt/about/data-quality"
      />
      <Header />

      <main id="main-content" tabIndex={-1} className="flex-1 py-12 lg:py-16">
        <div className="container max-w-3xl">
          <div className="label-eyebrow mb-3">Trust report · last 30 days</div>
          <h1
            className="text-3xl lg:text-5xl text-foreground mb-6 leading-[1.1]"
            style={{ fontFamily: 'var(--font-display)', fontWeight: 500, letterSpacing: '-0.02em' }}
          >
            {headline}
          </h1>
          <p className="text-base text-muted-foreground mb-10 max-w-2xl">
            We don&apos;t just claim to compare Amazon EU marketplaces for Malta delivery — we
            measure ourselves on every click. This page is updated daily from our trust
            loop and is the source-of-record for the homepage.
          </p>

          {isLoading && (
            <div className="rounded border border-border/40 bg-card/40 px-4 py-6 text-sm text-muted-foreground animate-pulse">
              Loading the last 30 days…
            </div>
          )}

          {isError && (
            <div className="rounded border border-warning/40 bg-warning/5 px-4 py-3 text-sm">
              We couldn&apos;t load the report just now. Refresh in a moment, or check
              {' '}
              <a className="underline" href="/contact">contact</a>{' '}
              if it persists.
            </div>
          )}

          {catalog && (
            <section
              data-testid="catalog-health"
              className="mb-10 rounded border border-border/40 bg-card/50 p-5"
            >
              <h2 className="text-lg font-medium mb-1">Catalog health</h2>
              <p className="text-sm text-muted-foreground mb-4">
                Live snapshot of what we're tracking and whether the daily
                refresh is keeping pace.
              </p>
              <dl className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <div>
                  <dt className="label-eyebrow">Products tracked</dt>
                  <dd className="text-2xl font-semibold mt-1 tabular-nums">
                    {formatNumber(catalog.products.total, localeBcp47)}
                  </dd>
                  <dd className="text-xs text-muted-foreground mt-1">
                    {formatNumber(catalog.products.purchasable, localeBcp47)} purchasable now
                  </dd>
                </div>
                <div>
                  <dt className="label-eyebrow">Newest price</dt>
                  <dd className="text-2xl font-semibold mt-1">
                    {formatRelative(catalog.freshness.newestPriceAt)}
                  </dd>
                </div>
                <div>
                  <dt className="label-eyebrow">Oldest price</dt>
                  <dd className="text-2xl font-semibold mt-1">
                    {formatRelative(catalog.freshness.oldestPriceAt)}
                  </dd>
                </div>
                <div>
                  <dt className="label-eyebrow">Daily refresh</dt>
                  <dd
                    className={cn(
                      'text-2xl font-semibold mt-1',
                      catalog.cron.dailyDeliveryRefreshStale && 'text-warning'
                    )}
                  >
                    {formatRelative(catalog.cron.dailyDeliveryRefreshLastSuccessAt)}
                  </dd>
                  <dd className="text-xs text-muted-foreground mt-1">
                    {catalog.cron.dailyDeliveryRefreshStale
                      ? 'stale — last success > 26h ago'
                      : `enqueued ${catalog.cron.dailyDeliveryRefreshLastEnqueued ?? 0} jobs`}
                  </dd>
                </div>
              </dl>
            </section>
          )}

          {data && (
            <div className="space-y-10">
              <section>
                <h2 className="text-lg font-medium mb-4">What we measured</h2>
                <dl className="grid grid-cols-2 gap-4">
                  <div className="rounded border border-border/40 bg-card/50 p-4">
                    <dt className="label-eyebrow">Clicks measured</dt>
                    <dd className="text-2xl font-semibold mt-1">
                      {formatNumber(totalClicks, localeBcp47)}
                    </dd>
                    <dd className="text-xs text-muted-foreground mt-1">
                      Since {data.sinceDay}
                    </dd>
                  </div>
                  <div className="rounded border border-border/40 bg-card/50 p-4">
                    <dt className="label-eyebrow">Match rate</dt>
                    <dd className={cn(
                      'text-2xl font-semibold mt-1',
                      data.matchRate === null && 'text-muted-foreground',
                    )}>
                      {data.matchRate === null ? 'in progress' : formatPct(data.matchRate)}
                    </dd>
                    <dd className="text-xs text-muted-foreground mt-1">
                      {data.matchRate === null
                        ? 'Survey loop is being built — figure publishes when ready.'
                        : 'Click price vs Amazon checkout, last 30 days.'}
                    </dd>
                  </div>
                </dl>
              </section>

              <section>
                <h2 className="text-lg font-medium mb-2">Freshness at click time</h2>
                <p className="text-sm text-muted-foreground mb-4">
                  How stale was the data users actually clicked on? Lower buckets are
                  better — they mean our cache layer was keeping pace.
                </p>
                <div className="rounded border border-border/40 bg-card/50 p-4">
                  {ageTotal === 0 ? (
                    <p className="text-sm text-muted-foreground">No clicks in the window.</p>
                  ) : (
                    <ul className="space-y-2">
                      {(Object.keys(AGE_BUCKET_LABEL) as Array<keyof typeof AGE_BUCKET_LABEL>).map((k) => {
                        const n = ageBuckets ? ageBuckets[k] : 0;
                        const pct = ageTotal > 0 ? (n / ageTotal) * 100 : 0;
                        return (
                          <li key={k} className="flex items-center gap-3 text-sm">
                            <span className="w-24 text-muted-foreground tabular-nums">
                              {AGE_BUCKET_LABEL[k]}
                            </span>
                            <span className="flex-1 h-2 rounded bg-muted overflow-hidden">
                              <span
                                className="block h-full bg-primary origin-left"
                                style={{ transform: `scaleX(${pct / 100})` }}
                              />
                            </span>
                            <span className="w-16 text-right tabular-nums">
                              {formatPct(ageTotal > 0 ? n / ageTotal : 0)}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </section>

              <section>
                <h2 className="text-lg font-medium mb-2">Inferred-free-shipping rate</h2>
                <p className="text-sm text-muted-foreground mb-4">
                  Some Amazon listings show a delivery date but no shipping cost line. We
                  infer those as free. This number is how often that happened — and we
                  monitor it daily so a regression in that inference doesn&apos;t silently
                  drift our recommendations.
                </p>
                <div className="rounded border border-border/40 bg-card/50 p-4 flex items-baseline gap-3">
                  <div className="text-3xl font-semibold">
                    {formatPct(data.inferredFreeRate)}
                  </div>
                  <div className="text-sm text-muted-foreground">
                    of clicks · alert threshold 2%
                  </div>
                </div>
              </section>

              <section>
                <h2 className="text-lg font-medium mb-2">Per-marketplace click split</h2>
                <p className="text-sm text-muted-foreground mb-4">
                  Where Maltese users clicked through. Skewed toward DE/IT in line with
                  what actually delivers; FR/ES present but less common.
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(['DE', 'IT', 'FR', 'ES'] as const).map((mp) => (
                    <div key={mp} className="rounded border border-border/40 bg-card/50 p-3 text-center">
                      <div className="label-eyebrow">Amazon {mp}</div>
                      <div className="text-xl font-semibold mt-1">
                        {formatNumber(data.byMarketplace[mp], localeBcp47)}
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              <p className="text-xs text-muted-foreground pt-4">
                Last generated {new Date(data.generatedAt).toLocaleString(localeBcp47)}.
              </p>
            </div>
          )}
        </div>
      </main>

      <Footer />
    </div>
  );
};

export default DataQuality;
