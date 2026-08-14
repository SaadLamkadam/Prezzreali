# Scraper and Fallback Coherence and SWOT Gap Analysis

Date: May 1, 2026  
Scope: Amazon search scraping, product-page hydration, offer-listing fallback, stale-cache fallback, affiliate search fallback, refresh workers, and frontend-facing fallback states.

## Method

This review used code inspection of the current backend and client search flow. No production scraping was run. The worktree contains active in-progress changes, so this document describes the current local implementation as observed.

Primary files reviewed:

- `backend/src/routes/search.js`
- `backend/src/services/amazonSearch.js`
- `backend/src/services/productHydrator.js`
- `backend/src/services/offerListingScraper.js`
- `backend/src/services/amazonSession.js`
- `backend/src/services/dealDiscovery.js`
- `backend/src/workers/searchRefreshWorker.js`
- `backend/src/workers/refreshWorker.js`
- `backend/src/services/refreshQueue.js`
- `src/hooks/useCompareSearchPolling.ts`
- `src/hooks/useHydrationStream.ts`
- `src/lib/api/search.ts`
- `src/components/AmazonSearchFallback.tsx`
- `src/components/compare/DegradedBanner.tsx`
- `src/components/compare/CacheFreshnessChip.tsx`

## Executive Summary

The scraper/fallback architecture is materially stronger than a naive scrape-on-every-search design. It has clear layers: query validation, query cache, catalog fallback, live search scrape, stale-cache fallback, affiliate search links, product hydration, offer-listing recovery, circuit breakers, queue retries, and operational telemetry.

The main gap is not lack of fallback paths. It is fallback semantics. Several paths correctly preserve user flow, but the meaning of the returned data can become ambiguous: confirmed Malta shipping, inferred shipping, checkout-only shipping, stale cache, marketplace failure, and blocked marketplace are all different states. The backend mostly models those differences, but the API contract and frontend do not consistently expose them as first-class user-facing states.

Recommended priority: make the fallback contract explicit and end-to-end. The user should always know whether a result is confirmed, inferred, stale, unavailable, or only available as an external Amazon search link.

## Pipeline Map

### Search Request Path

1. Validate query, cursor, limit, and marketplace parameters before touching the DB or scraper.
2. Check `search_cache` by lowercased query.
3. If fresh cache exists, merge with live product rows and return `scraped-cached`.
4. If no fresh cache, search local catalog and return `catalog`.
5. If no catalog match, scrape Amazon search pages and return `scraped-live`.
6. Persist scraped product shells and enqueue hydration jobs.
7. If live scrape fails but stale cache exists, return stale `scraped-cached` with `degraded: true`.
8. If no scrape and no cache, return `amazon-search` with affiliate-tagged marketplace search links.

### Hydration Path

1. Worker claims queued `(asin, marketplace)` jobs.
2. `productHydrator` opens the Amazon PDP in a Malta-context session.
3. It extracts buy-box availability, base price, Malta shipping, and delivery estimate.
4. If the buy-box cannot ship, is unavailable, or has no featured offer, it escalates to the offer-listing scraper.
5. If shipping is still unknown, fallback tiers may try cart simulation, sibling-marketplace inference, weight tariff, or crowdsourced click evidence.
6. Worker writes a terminal row on retry exhaustion so UI does not spin forever.

### User-Facing Fallback Path

1. Cached results show a freshness chip.
2. Stale-cache fallback can show a degraded banner.
3. No-result fallback shows Amazon marketplace search links.
4. Hydration progress streams via SSE, with lightweight status polling as fallback.

## What Is Working

1. Query-budget protection is strong

`search.js` rejects short, empty, control-character, HTML-like, symbol-only, invalid cursor, invalid limit, and invalid marketplace requests before DB/scraper work. This prevents junk traffic from turning into Amazon scrape pressure.

2. Cache-first design protects both UX and scraper health

Fresh `search_cache` responses avoid live scrapes. Stale cache is preserved during refresh failures. Search-refresh worker keeps hot queries warm with one in-flight refresh and backoff. This is the right strategic model for Amazon scraping.

3. Circuit breaker reduces self-inflicted blocking

`amazonSession.js` tracks recent failures per marketplace and opens a cooldown window after repeated 503/429/bot-challenge signals. Search and hydration both respect that block state. This is essential for keeping a degraded marketplace from taking down the whole pipeline.

4. Hydration separates search discovery from truth

Search-result cards are treated as discovery signals only. Shipping and delivered totals remain null until hydration confirms them. This preserves the product promise: ranked delivered price to Malta, not item-only price.

5. Offer-listing fallback covers a real Amazon failure mode

The PDP buy-box often misses third-party sellers that can ship to Malta. The offer-listing scraper is a good recovery layer because it checks the seller list rather than accepting a failed buy-box as final.

6. Worker terminal writeback prevents infinite pending UI

When hydration retries exhaust, the worker marks the row as verification failed and clears `needsHydration`. That is better than leaving users in an endless "checking" state.

7. Telemetry exists at the right layers

There is telemetry for search cache hit/miss, cache age at hit, click-through age, worker success/failure, per-marketplace hydration health, and health endpoint breaker snapshots. This gives operators a practical way to detect scraper degradation.

## Coherence Gaps

### P0 - Blocking / Integrity

1. Fallback result semantics are not strict enough end-to-end

The backend distinguishes `shippingPriceSource` values like `confirmed`, `inferred`, `checkout-only`, `marketplace-inferred`, `weight-tariff-estimated`, and `crowdsourced-click`. But ranking and response semantics can still treat any numeric shipping price as enough to compute a delivered total.

Risk: an inferred or estimated shipping figure can appear too close to a confirmed delivered total, weakening the "real price" promise.

Recommendation:

- Define a strict `verificationTier` on every price row: `confirmed`, `inferred`, `estimated`, `checkout_only`, `failed`, `pending`.
- Only `confirmed` rows should be eligible for "best verified deal" language.
- Inferred/estimated rows can be shown and ranked separately, but should never visually merge with confirmed rows.

2. API contract does not fully model scraper/fallback states

`SearchResponse` models `mode`, cache freshness, degraded cache, and marketplace links, but does not explicitly type `blockedMarketplaces` or `failedMarketplaces`, even though the backend returns them. It also does not expose per-marketplace fallback reasons in a way the frontend can render consistently.

Risk: the backend knows "FR failed" or "ES blocked", but the UI may only show generic loading, missing rows, or search links.

Recommendation:

- Extend `SearchResponse` with typed `blockedMarketplaces`, `failedMarketplaces`, and `fallbackReason`.
- Add per-marketplace status to price rows or response metadata: `searched`, `blocked`, `failed`, `pending_hydration`, `verified`, `not_sold_here`.
- Render those states deliberately in compare results and empty/fallback states.

### P1 - High

3. Cache key ignores marketplace filter

`search_cache` is keyed by lowercased query, while requests can filter marketplaces. The response filters price rows at pagination time, but the cached scrape envelope and its blocked/failed metadata may have been produced under a different marketplace set.

Risk: a marketplace-filtered query can inherit metadata or pagination behavior from a broader/narrower scrape. This can create confusing "has more" states or missing fallback links.

Recommendation:

- Include a normalized marketplace mask in the cache key, or store per-query cache entries with marketplace coverage metadata.
- At minimum, record `scrapedMarketplaces` and use it when computing `hasMore`, fallback links, and cache freshness.

4. Fallback links are inconsistent for partial failures

When live scrape returns products and some marketplaces are blocked, the backend can return marketplace search links for blocked marketplaces. Failed but non-blocked marketplaces are logged and returned as metadata, but the frontend fallback affordance is not consistently presented for them.

Risk: a user may see DE/IT results while FR/ES silently failed, with no obvious way to continue the search on the failed marketplace.

Recommendation:

- Generate fallback marketplace links for both blocked and failed marketplaces.
- Label them differently: "Amazon blocked automated check" vs "Could not check this marketplace".
- Keep the links available beside marketplace rows, not only in empty states.

5. Future fallback tiers are mostly dormant

`resolveShippingFromFallbackTiers` supports cart simulation, sibling-marketplace inference, weight tariff, and crowdsourced clicks. In the current worker path, these inputs are not materially populated by queued jobs, and cart simulation is disabled by default.

Risk: code appears to provide robust fallback depth, but production behavior may rely mostly on PDP extraction plus offer-listing.

Recommendation:

- Treat these as explicit roadmap tiers until wired.
- Add telemetry for fallback tier usage by tier and marketplace.
- Only enable estimated tiers behind a product-quality flag and visual label.

6. Search scrape marketplace strategy is internally mixed

`amazonSearch.js` documents a DE/IT-anchor strategy for search-page scraping, with FR/ES filled by ASIN hydration. Some callers use DE/IT only, such as deal discovery. The main search route validates default marketplaces as DE/IT/FR/ES and passes that full set into `searchAllMarketplaces`.

Risk: comments and runtime behavior can diverge, increasing Amazon WAF exposure and making operator tuning harder.

Recommendation:

- Decide the default search scrape strategy in one place.
- If DE/IT-anchor is the intended model, make the route default reflect that and inject FR/ES pending rows for hydration.
- If all-four scrape is intentional, update comments and telemetry thresholds accordingly.

### P2 - Medium

7. Expand endpoint re-enqueues hydration on cached/catalog pages

The main cache/catalog search branches deliberately avoid per-search hydration enqueue to reduce scrape amplification. The `/expand` endpoint enqueues hydration for cached/catalog pages.

Risk: "Load more" can become a hidden hydration pressure multiplier, especially for popular broad queries.

Recommendation:

- Apply the same read-only principle to cached/catalog expand paths unless rows are newly scraped.
- If re-enqueue is necessary, reuse the same explicit throttle and telemetry counter so operator dashboards show it.

8. Stale-cache fallback uses the same `scraped-cached` mode as fresh cache

The backend adds `degraded: true`, which is good, but mode remains `scraped-cached`.

Risk: analytics and UI code can accidentally treat stale-degraded and normal cached responses the same.

Recommendation:

- Keep `degraded: true`, but also add `fallbackReason: 'live_scrape_failed_stale_cache'`.
- Track degraded-cache responses separately in cache metrics.

9. Affiliate fallback link quality depends on server tag availability, but client has an untagged fallback

`AmazonSearchFallback` creates untagged Amazon search URLs client-side if server links are unavailable.

Risk: in the exact failure mode where the backend cannot provide links, the app may still send users to Amazon without attribution. That may be acceptable for UX, but it is an explicit revenue tradeoff.

Recommendation:

- Make untagged fallback visually/operator-distinct, or avoid rendering untagged links in production unless the backend explicitly says tags are unavailable.
- Add telemetry for `hasAffiliateTag: false` fallback impressions/clicks.

10. Product shell persistence is intentionally partial but needs stale-data cleanup

Search scrapes persist product shells and pending marketplace rows. If hydration repeatedly fails, terminal writeback helps. But old shells, stale images, and stale source ranks can accumulate.

Recommendation:

- Add aging policy for stale pending/failed rows.
- Track last successful verification per ASIN/marketplace.
- Consider pruning or deprioritizing products with no confirmed marketplace after N days.

### P3 - Polish / Operations

11. Error messages are good for logs, weaker for user-facing fallback copy

Backend logs distinguish WAF challenge, HTTP errors, failed marketplaces, stale cache, and empty scrape. User copy is more generic.

Recommendation: map backend states to simple copy:

- "Checked Amazon.de and Amazon.it"
- "Amazon.fr blocked automated checks"
- "Amazon.es did not respond"
- "Showing cached results from 42 minutes ago"
- "Shipping shown only at Amazon checkout"

12. Health ranking is not yet connected to scrape scheduling

`rankMarketplacesByHealth` exists, but search/hydration ordering is mostly static. The health ranking can become a scheduler input.

Recommendation: use health ranking to order hydration jobs within the same priority tier and to choose search anchors during degraded periods.

## SWOT

### Strengths

- Strong layered architecture: cache, catalog, live scrape, stale cache, affiliate links, hydration, offer listing, retry/writeback.
- Query validation reduces scraper budget abuse.
- Circuit breakers and session reset logic reduce repeated Amazon challenge pressure.
- Hydration model preserves truth by not inventing delivered totals from search cards.
- Offer-listing fallback addresses a high-value real-world gap in PDP buy-box scraping.
- SSE/status polling is efficient and avoids repeated full search refetches.
- Telemetry exists for search, cache age, clicks, workers, marketplaces, and health.

### Weaknesses

- Fallback states are modeled more richly in backend internals than in the public API and frontend.
- Confirmed, inferred, estimated, checkout-only, failed, and pending shipping can be visually or analytically conflated.
- Search cache key does not encode marketplace coverage.
- Main search route behavior appears to conflict with the documented DE/IT-anchor scraping strategy.
- Some fallback tiers are implemented as hooks but not fully wired with real evidence.
- Client can fall back to untagged Amazon links if server fallback links are unavailable.

### Opportunities

- Make `verificationTier` a core domain concept and build UI trust labels around it.
- Turn blocked/failed marketplace metadata into useful user actions rather than silent diagnostics.
- Use marketplace health metrics to adapt scraping order and reduce WAF exposure.
- Add fallback-tier analytics to learn which recovery paths actually save searches.
- Build a data-quality dashboard around stale rows, terminal failures, inferred totals, and checkout-only rows.
- Create a scraper contract test suite from captured Amazon HTML fixtures for every marketplace and fallback tier.

### Threats

- Amazon layout or WAF changes can quickly degrade search and hydration extraction.
- Too much live scrape pressure from broad searches or expand pagination can trip circuit breakers.
- Estimated shipping presented too confidently can damage user trust in the "real price" promise.
- Stale cache can become misleading if worker refresh silently stops and degraded states are not prominent.
- Untagged fallback links can leak high-intent outbound clicks.
- Partial marketplace failures can bias rankings toward marketplaces that are easier to scrape rather than actually cheapest.

## Recommended Remediation Plan

1. Formalize the fallback contract

Add `verificationTier`, `fallbackReason`, `blockedMarketplaces`, `failedMarketplaces`, and `scrapedMarketplaces` to the API contract. Update client types and rendering to match.

2. Separate confirmed ranking from estimated ranking

Use confirmed delivered totals for "best deal" and primary ordering. Show inferred/estimated/checkout-only rows as useful but lower-confidence evidence.

3. Fix marketplace-aware caching

Either include marketplace coverage in the cache key or store coverage metadata and enforce it during pagination, fallback link generation, and freshness display.

4. Normalize search scrape strategy

Choose DE/IT-anchor or all-four search scraping as the product default. Encode it once and make comments, telemetry, and worker behavior match.

5. Surface partial marketplace fallback links

Generate and render Amazon fallback links for both blocked and failed marketplace checks, not only total no-result states.

6. Instrument fallback-tier usage

Track PDP success, offer-listing recovery, stale-cache recovery, affiliate-search fallback, checkout-only, inferred, estimated, and terminal verification failure as separate counters.

7. Add scraper fixture regression tests

Build fixtures for:

- Search result cards by marketplace.
- PDP confirmed paid shipping.
- PDP confirmed free shipping.
- PDP checkout-only shipping.
- PDP no Malta shipping.
- PDP no featured offer.
- Offer-listing recovery.
- WAF/challenge/empty body.

8. Gate untagged fallback links

In production, avoid silent untagged outbound links unless explicitly allowed. At minimum, track them as revenue leakage.

## Definition of Done for Next Scraper/Fallback Pass

- Search API response types include marketplace failure/block metadata.
- Every price row has a clear verification tier.
- Confirmed, inferred, estimated, checkout-only, pending, and failed states render differently in the UI.
- Stale-cache fallback is separately tracked from normal cache hits.
- Marketplace-filtered searches cannot reuse misleading cache coverage metadata.
- Partial marketplace failures produce user-visible fallback actions.
- Hydration worker metrics include fallback tier usage.
- Fixture tests cover the main Amazon layout and fallback cases per marketplace.
