# UI/UX Visual Coherence and SWOT Gap Analysis

Date: May 1, 2026  
Scope: PrezzReali public shopping flow, primarily home, compare/search, result loading, filters, and error states.

## Method

This review combined code inspection with local visual checks on the Vite app at `http://127.0.0.1:5173/`. Temporary desktop and mobile screenshots were used during review and then removed so this document remains the only audit artifact.

Important limitation: the current worktree contains an active UI refactor where `Compare.tsx` and `FeaturedDeals.tsx` import `ProductCard`, but `src/components/ProductCard.tsx` is currently empty. That causes the compare results page to fail once real results render with:

```text
The requested module '/src/components/ProductCard.tsx' does not provide an export named 'ProductCard'
```

This blocks complete evaluation of the settled result-card experience. Findings below still cover the visible home page, compare entry/search states, loading states, filters, global design system, and the error-state fallout from that regression.

## Executive Summary

The UI has a strong visual foundation: editorial typography, restrained retail colors, clear product-search positioning, and a trust-forward comparison story. The home page feels materially more coherent than a generic price-comparison dashboard because it has a distinct type system, mascot asset, live catalog proof, and a compact conversion path.

The largest UX risk is not styling. It is flow continuity. The user can move from a polished search entry into a generic app error because the current product-card refactor is incomplete. The second risk is information hierarchy in the compare flow: search, verification, filters, result counts, freshness, and delivery confidence are all useful, but they compete for attention without a strict priority model.

Recommended priority: restore a working product-card/results surface first, then unify the product-card pattern across home deals and compare results, then tighten mobile compare hierarchy.

## Visual Coherence Findings

### What Is Working

1. Distinct brand system

The app has named tokens for color, type, spacing, shadows, and editorial layout in `src/index.css`. The visual intent is explicit: warm neutrals, petrol/forest accents, Cabinet Grotesk for display, Satoshi for body, soft borders, and low-contrast tactile surfaces. This gives the UI a recognizable personality instead of relying on default shadcn styling.

Evidence:

- `src/index.css`: design tokens and typography system.
- `src/pages/Index.tsx`: hero, coverage chips, live stats, steps, examples, featured deals, and trust copy.

2. Home page conversion path is clear

The desktop home page has a clean left-to-right hierarchy:

- Brand/navigation
- Large value proposition
- Supporting copy
- Search input and CTA
- Suggested searches
- Live stats and marketplace coverage
- Mascot as a brand accent

The mascot does useful brand work without dominating the action area. The above-the-fold experience is coherent and appropriately commercial.

3. Mobile home page retains the core story

After animations settle, the mobile home page keeps the right order: brand, headline, copy, search, suggestions, trust stats. The header remains compact, and hiding desktop nav links keeps the top bar usable.

4. Loading state matches the product-grid model

`CompareLoadingState` uses skeleton product cards and a filter sidebar placeholder, which prepares users for the eventual layout. This is better than a spinner-only search state because it communicates that a ranked catalog is being built.

5. Trust signals are integrated into the flow

The compare page includes cache freshness, verification progress, degraded-data notices, URL cleanup notices, and Malta shipping restriction warnings. This supports the product promise: delivered price to Malta, not just item price.

### Visual Friction

1. Button and control radii are slightly inconsistent

The design system sets `--radius: 0.5rem`, while search inputs and hero CTAs use `rounded-xl`. Cards, filters, and buttons mix `rounded`, `rounded-lg`, and `rounded-xl`. The app still looks coherent, but the control language is not fully settled.

Recommendation: define two allowed radii for this app:

- `8px` for cards, filters, dropdowns, and product containers.
- `12px` only for primary search inputs and high-emphasis CTAs.

2. Home and compare use different search compositions

The same `SearchBar` is reused, which is good, but the surrounding layouts change the perceived hierarchy. On home, search is the core conversion action. On compare, the search row competes with a large "Compare Prices" heading, verification notices, filters, and loading/result metadata.

Recommendation: make compare search more compact after query submission. Preserve editability, but reduce its visual weight once the user is already in result-review mode.

3. Product surface is mid-refactor

The code has moved both compare results and featured deals toward `ProductCard`, but the component is empty. This is a coherence opportunity, but currently a breaking gap. Once implemented, it can unify:

- Home featured deals.
- Compare result cards.
- Related result cards.
- Product detail entry points.

4. Mobile compare has too many stacked signals before the first result

On mobile, a query page shows:

- Heading.
- Search box and CTA.
- Data source.
- Verification meter.
- Sort and filter controls.
- Results title.
- Result count.
- Product image.

Each piece is reasonable, but the combined stack delays the product content. The first visible product appears only after a fairly tall preamble.

Recommendation: collapse low-priority trust metadata on mobile once results exist. For example, make freshness/verification a compact single line or chip row and place it below the result count.

5. Error boundary is visually acceptable but too generic for the shopping context

The error boundary uses correct spacing, iconography, and actions, but it loses the search context. For a price comparison site, the user needs recovery paths like "Try search again", "Back to results", or "Search another product", not only reload and home.

## UX Gap Analysis

### P0 - Blocking

1. Compare results crash after data resolves

Current state:

- `src/pages/Compare.tsx` imports `ProductCard`.
- `src/components/FeaturedDeals.tsx` imports `ProductCard`.
- `src/components/ProductCard.tsx` exists but is empty.
- Browser runtime error: no named export `ProductCard`.

User impact: the user starts a search, sees progress, then lands on a generic error page. This breaks the core revenue path.

Recommended fix: implement `ProductCard` immediately or temporarily restore `PriceComparisonTable` in compare and the existing featured-deal article in `FeaturedDeals`.

Acceptance criteria:

- `/compare?q=airpods` renders results without hitting the error boundary.
- Featured deals render on home when data exists.
- Product card supports at least `variant="compare"` and `variant="deal"` if those APIs remain.

### P1 - High

2. Product-card abstraction needs a clear information contract

The compare result card and deal card should not expose the same information with different priorities.

Compare-card priority:

- Product image.
- Product title.
- Best delivered total.
- Marketplace and delivery confidence.
- Per-marketplace rows or expandable offer detail.
- Buy/compare actions.

Deal-card priority:

- Product image.
- Deal price.
- Saving/spread if valid.
- Marketplace.
- Compare action.
- Buy action.

Gap: without a contract, `ProductCard` can become a crowded universal card and reduce clarity.

3. Mobile compare should show product value sooner

Current mobile result entry shows too much control/status chrome before product evidence. The verification meter is valuable, but it should not push the first product far down the page.

Recommendation:

- Keep heading and search compact.
- Use a single row for result count plus verification/freshness status.
- Put sort/filter controls in a sticky or collapsible row.
- Move detailed verification copy behind a disclosure.

4. Search bar does not carry query state visually

The compare URL has `q=airpods`, but the rendered search input appears empty in screenshots. Users may wonder whether they are editing the current search or starting over.

Recommendation: initialize `SearchBar` with the current query when used on compare, or add a visible "current query" token beside the result heading.

### P2 - Medium

5. Header mobile navigation hides core destinations

On mobile, the header hides Home, Compare, and Contact, leaving donate, theme, and language visible. The brand link still returns home, but Compare and Contact become less discoverable.

Recommendation: add a small menu trigger or prioritize Compare over Donate on narrow screens.

6. Suggested search chips are useful but visually secondary to an unclear interaction model

The chips look clickable and help empty-state discovery, but they are visually close to tags. Consider a slightly stronger hover/focus affordance and ensure the chips have clear button semantics.

7. Trust language needs strict freshness rules across all visible copy

The code already gates some freshness claims, which is good. The UX gap is consistency: all "live", "latest", "refreshed", and "verified" language should share one freshness vocabulary so users understand the difference between catalog, cached scrape, active verification, and stale fallback.

### P3 - Polish

8. Hero animation can create washed-out screenshots before settling

An immediate mobile screenshot caught the animated content in a very low-opacity state while the header was normal. After waiting, the page looked correct. This is not a persistent visual bug, but it can affect perceived performance and automated visual tests.

Recommendation: keep fade-in duration short, avoid delaying critical text, and disable nonessential entry animation under reduced motion.

9. Marketplace flags are fast to scan but can overcarry meaning

Flags work well for DE/IT/FR/ES, but they should not be the only marketplace identifier. Current UI usually includes text labels, which is good. Preserve that standard in `ProductCard`.

## SWOT

### Strengths

- Clear niche: Amazon delivered-price comparison for Malta is specific and easy to understand.
- Distinct visual identity: mascot, editorial typography, warm retail palette, and restrained layout.
- Strong trust architecture: freshness, verification, degraded data, URL cleanup, and Malta restriction warnings are built into the product flow.
- Reusable primitives: shadcn-style UI components and Tailwind tokens create a scalable base.
- Mobile home page is focused after animation settles: headline, search, suggestions, and proof remain understandable.

### Weaknesses

- Core compare path currently breaks because `ProductCard` is empty while imported by live pages.
- Compare mobile hierarchy is heavy before product content appears.
- Search input on compare does not visually reflect the active query.
- Error state is generic and loses shopping/search context.
- Header mobile navigation deprioritizes core app routes while keeping secondary controls visible.
- Control radius and component density vary enough to slightly weaken the otherwise disciplined visual language.

### Opportunities

- Turn `ProductCard` into a coherent cross-surface product system for deals, compare results, related results, and product pages.
- Make verification/freshness a compact trust layer rather than a large pre-results block on mobile.
- Add a focused "result review" mode after search, where product evidence becomes dominant and search becomes an edit control.
- Improve recovery UX with contextual error states and search-preserving retry paths.
- Use the Malta-specific trust story as a differentiator: make "delivered total", "shipping included", and "verified for Malta" visually consistent and unmistakable.

### Threats

- A broken compare path directly threatens user trust and affiliate conversion.
- If verification/loading states feel too busy, users may perceive the product as slow even when the system is doing useful work.
- Generic error recovery can cause abandonment during high-intent searches.
- If deal cards and compare cards diverge visually, users may not understand that both are part of the same price-confidence system.
- Overuse of "live" or "verified" language without consistent state labels could create credibility risk when data is stale or partially checked.

## Recommended Remediation Plan

1. Restore the core result path

Implement `ProductCard` or roll back its usage until it is ready. This is the only P0 because it blocks the primary workflow.

2. Define the product-card contract

Document props, variants, required data, loading behavior, empty states, and action placement before expanding use. Keep deal and compare variants distinct but visually related.

3. Compress mobile compare chrome

Reduce the vertical preamble before the first product. Aim for first product evidence to appear within the first mobile viewport after results load.

4. Preserve active query context

Pass the current query into `SearchBar` on compare or add a stable query token near the result heading. Users should never have to infer what search produced the results.

5. Upgrade contextual recovery

Extend the error boundary or route-level fallback for compare so it can keep the query and offer "Try again", "Edit search", and "Go home".

6. Normalize visual tokens

Audit button/input/card radii, shadow levels, and focus states. Keep the existing palette and typography; the issue is consistency, not direction.

## Definition of Done for Next UI Pass

- Home page renders without console/page errors at desktop and mobile.
- `/compare?q=airpods` renders loading, results, filters, and product cards without error boundary fallback.
- First mobile result appears in the first viewport or very near it after search metadata is shown.
- Deal cards and compare cards share image treatment, title treatment, price formatting, marketplace labeling, and action hierarchy.
- Error recovery preserves search context.
- Visual regression screenshots are captured for home desktop, home mobile, compare loading, compare results desktop, and compare results mobile.
