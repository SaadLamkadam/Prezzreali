# PrezzReali — Local Operating Constitution

This file is the operating constitution for all Claude Code sessions in this repository. It overrides generic defaults wherever they conflict with the rules below.

---

## Project

**PrezzReali** (malta-price-compare) is an Amazon EU price comparison tool for Malta buyers.

- Frontend: React 18 + Vite, deployed on Vercel
- Backend: Node.js 20 + Express 4, deployed on Railway
- Database: MongoDB Atlas
- Background workers: refreshWorker, searchRefreshWorker (always-on, same Railway process)
- Cron: node-cron inside server.js (same Railway process)

---

## ⚠️ V1 PRODUCT STATE — READ BEFORE ANY WORK ⚠️

**This section overrides any earlier assumptions about the product. Read it first.**

### What PrezzReali V1 is

PrezzReali V1 is a **base-price comparison tool** across Amazon DE, IT, FR and ES. It shows the cheapest listed price for a product across four EU Amazon marketplaces and links directly to that marketplace.

**Competitive baseline: Hagglezon (hagglezon.com)**
Hagglezon has 786K monthly visits doing exactly this — showing base prices only, no confirmed shipping, redirect to Amazon. They have no delivery confirmation. They show base prices across EU marketplaces and earn affiliate commission. PrezzReali is the Malta-focused equivalent. Use Hagglezon as the north star for UX, product scope, and what "good enough to ship" means.

### What V1 does NOT do (and must not be built as if it does)

- **No confirmed Malta shipping cost.** Amazon hardened guest address-change in 2025. All sessions return `isAddressUpdated:0`. Shipping confirmation requires either Amazon Creators API (needs 10 qualifying affiliate sales) or authenticated sessions (not yet set up). Do not build features that assume shipping confirmation works.
- **No delivery verification UX.** The "Verifying Malta delivery..." progress bar has been removed. Do not reintroduce it. Do not show progress bars, verification meters, or spinners that imply delivery is being confirmed.
- **No total price.** `totalPrice` is not shown in V1 because shipping is not confirmed. All displayed prices are base prices. The UI shows "From €X" not a total.
- **No Malta-deliverable filtering.** The Malta shipping filter was removed from the main UX. Products are shown regardless of confirmed Malta deliverability.

### What V1 shows

- Base price (€) across Amazon DE, IT, FR, ES
- Which marketplace has the lowest base price
- Direct affiliate link to that marketplace
- Product title, image, rating, availability status
- Cross-marketplace price delta (how much cheaper the cheapest marketplace is vs the most expensive)

### Core promise (V1)

Every base price shown is accurate as of the last scrape. We show prices, not guesses. We do not show delivery costs we have not confirmed. When in doubt, show less — never fabricate a total.

### Path to V2

1. 10 qualifying affiliate sales → Amazon Creators API eligibility
2. Creators API → legitimate shipping data including Malta
3. V2: confirmed Malta totals, sorted by delivered price, re-enable delivery UX

Until Creators API is live, all delivery/shipping work is deferred. Do not spike on it.

---

## Operating Rules

### Read the registry first

Before any autonomous task in this repo, read:

1. `docs/AGENT_CONTEXT.md` — compressed startup context (architecture, critical invariants, do-nots)
2. `docs/KNOWN_GAPS.md` — documented gaps classified P0/P1/P2. Never build on a P0 gap without fixing it first.
3. The relevant subsection of `docs/MODULE_REGISTRY.md` for the module being changed.

### Minimal footprint

Change only what the task requires. Do not refactor, reorganize, or improve adjacent code unless explicitly asked. Do not add abstractions for speculative future use.

### Verify before claiming done

For any code change:

1. Run the relevant test suite (`cd backend && npm test` OR `pnpm test --run`)
2. Run `pnpm exec tsc --noEmit` if frontend files were touched
3. If an invariant test file is in scope, run it and confirm it passes

---

## Core UX Standard

**PrezzReali is a trust-first product.** Every UI decision must favor accuracy over optimism.

- Never show an estimated number as if it were confirmed.
- Never show a stale price without a staleness indicator.
- Never show a total — V1 shows base prices only. `totalPrice` is never displayed.
- An empty/pending state is always better than a fabricated one.
- Do not show delivery verification UX. The VerificationMeter component exists but is NOT rendered in Compare.tsx. Do not reintroduce it.
- "From €X" is the correct price display. Never "€X delivered" or "€X total" without confirmed shipping.

---

## Product Truth Rules

These are absolute. No exceptions.

1. `totalPrice` is only computed and returned when `shippingPriceSource === 'confirmed' || 'cart-simulated'`.
2. `hard_unavailable` products have `basePrice`, `shippingPrice`, and `totalPrice` all null.
3. `freshnessScore` is computed at response time in `normalizeMarketplacePrice` (search.js:319). It is never stored.
4. Affiliate URLs are only generated for purchasable rows.
5. Honeypot products (`_honeypot: true`) never appear in public listings.
6. Query validation runs before any scrape or DB query.
7. `_getMockDiscoveryCandidates` in `truth-first-engine.js:562` has no production guard — this is a live P0 gap. Do not call this method in production flows until the guard is added.

---

## Price Trust States

| State                     | Meaning                                           | Shows totalPrice? |
| ------------------------- | ------------------------------------------------- | ----------------- |
| `confirmed`               | Observed at checkout for Malta delivery           | YES               |
| `cart-simulated`          | Cart simulation returned Malta shipping cost      | YES               |
| `inferred`                | Derived from product weight + tariff tables       | NO                |
| `estimated`               | Model-based guess                                 | NO                |
| `checkout-only`           | Shipping cost only revealed at checkout           | NO                |
| `missing`                 | Could not determine shipping                      | NO                |
| `stale`                   | Shipping cost from a previous cycle               | NO                |
| `marketplace-inferred`    | Inferred from marketplace-level shipping policies | NO                |
| `weight-tariff-estimated` | Weight × tariff estimate                          | NO                |
| `crowdsourced-click`      | User-reported via affiliate click                 | NO                |

---

## Mandatory User Flows

These flows must always work. If a change breaks any of them, it is a blocker.

1. **Landing → Search → Compare results with base prices** — the golden path
2. **Affiliate link click from a product row** — affiliate commission flow (earns on click, not confirmed purchase)
3. **Mobile: all of the above at 390px viewport** — I10

**Removed from V1:**
- "Verifying..." delivery confirmation flow — removed. Amazon blocks guest address-change. Do not restore.
- Malta total price display — removed. No confirmed shipping data available. Do not restore.

---

## Anti-Fake-Green Policy

Do not mark a task complete when:

- A test passes because it mocks the thing under test
- A price appears in the UI but the underlying invariant test is failing
- A feature "works in dev" but requires `ALLOW_NON_MALTA_EGRESS=true` or `SKIP_DB=true`
- Hydration completes but via a non-Malta IP (prices are wrong but not null)

Always distinguish: works in dev / works with Malta context / works in production.

---

## Engineering Style

### Naming

- Backend files: camelCase, `.js`
- Frontend files: PascalCase for components, camelCase for utilities, `.tsx`/`.ts`
- Constants: `UPPER_SNAKE_CASE`
- MongoDB collections: `snake_case`

### File size

- Hard limit: 800 lines. Extract utilities when approaching this.
- `backend/src/routes/search.js` is an exception at 1663 lines — it is not a model to follow.

### Immutability

- Never mutate existing objects. Return new objects.

### Error handling

- Never swallow errors silently.
- Log with enough context to reconstruct what happened: at minimum `{asin, marketplace, action}`.

### No speculative code

- No feature flags, backwards-compatibility shims, or "we might need this later" abstractions.
- If something is unused, delete it — do not comment it out.

---

## Documentation Registry

| File                           | Purpose                                              |
| ------------------------------ | ---------------------------------------------------- |
| `docs/REGISTRY.md`             | Index of all docs                                    |
| `docs/AGENT_CONTEXT.md`        | Compressed startup context for agents                |
| `docs/ARCHITECTURE_MAP.md`     | Runtime topology, request lifecycle, deployment info |
| `docs/MODULE_REGISTRY.md`      | Every major module documented                        |
| `docs/ROUTE_REGISTRY.md`       | All routes with method, auth, rate limits            |
| `docs/DATA_REGISTRY.md`        | Every price field with trust implications            |
| `docs/INVARIANTS.md`           | 10 non-negotiable rules with tests                   |
| `docs/KNOWN_GAPS.md`           | 16 documented gaps classified P0/P1/P2               |
| `docs/IMPLEMENTATION_GUIDE.md` | 6 implementation recipes                             |
| `docs/TESTING_GUIDE.md`        | All test files and what they prove                   |
| `docs/DEBUGGING_GUIDE.md`      | Symptom-first debugging for 9 failure modes          |
| `docs/DECISION_LOG.md`         | Architecture and product decisions with reasoning    |
| `docs/project.registry.json`   | Machine-readable registry                            |

---

## Inline Comment Policy

Write a comment only when the WHY is non-obvious:

- A hidden constraint or external dependency
- A workaround for a specific upstream bug
- An invariant that would surprise a future reader

Do not write comments that:

- Describe what the code does (well-named identifiers do this)
- Reference the ticket, PR, or fix context ("added for issue #123")
- Are longer than one line

---

## Required Audit Before Major Work

Before implementing any feature that touches the search pipeline, hydration pipeline, or ranking logic:

1. Read `docs/INVARIANTS.md`. Identify which invariants are relevant.
2. Read `docs/KNOWN_GAPS.md`. Check if any P0/P1 gap is in the path.
3. Read the relevant module entry in `docs/MODULE_REGISTRY.md`.
4. Identify which invariant tests cover the area. Run them before making changes.
5. Run them again after. Both must pass.

---

## Gap Severity

| Severity | Meaning                                                                       |
| -------- | ----------------------------------------------------------------------------- |
| P0       | Blocks core flow or can mislead users about price/trust. Do not ship over it. |
| P1       | Serious correctness, UX, or reliability issue. Fix before related features.   |
| P2       | Polish, hardening, or future improvement. Note and move on.                   |

---

## Definition of Done

A task is done when:

- [ ] The relevant unit tests pass
- [ ] No invariant test is newly failing
- [ ] `pnpm exec tsc --noEmit` passes (for frontend changes)
- [ ] The change does not introduce a new P0 gap
- [ ] If ranking logic was changed: a product with confirmed shippingPrice still ranks above one without, even if the latter has a lower basePrice

For UI changes:

- [ ] Works at 320px (no horizontal scroll)
- [ ] Works at 1440px
- [ ] Empty state is handled explicitly
- [ ] Loading state is handled explicitly
- [ ] Error state is handled explicitly

---

## Build Gate Rule

A feature is not release-complete if `pnpm build` hangs.

A hanging build is a P1 release blocker.

The agent must not treat a successful dev server as equivalent to a production build.

If build hangs, the next task must be build forensics only:

- no feature work
- no UI polish
- no unrelated refactor
- no skipped build

The build must either complete or fail with a clear actionable error.

---

## Verification Discipline

- A feature is not verified by its own happy-path test passing.
- A feature is verified when the invariant tests that constrain it also pass.
- Run `backend/src/engines/product-resolver.invariants.test.js` after any change to price normalization.
- Run `src/pages/Compare.invariants.test.tsx` after any change to the compare page or ranking.

---

## Testing Expectations

| Type                     | Command                     | Scope                             |
| ------------------------ | --------------------------- | --------------------------------- |
| Backend unit/integration | `cd backend && npm test`    | All backend `*.test.js` files     |
| Frontend unit/component  | `pnpm test --run`           | All frontend `*.test.ts(x)` files |
| E2E                      | `pnpm exec playwright test` | All `e2e/*.spec.ts` files         |
| Type check               | `pnpm exec tsc --noEmit`    | Full TypeScript compilation       |

Minimum coverage expectation: 80%. Invariant tests are not optional.

What is NOT covered (known gaps G4, G10, G11):

- `catalogCrawler.js` has no unit tests
- No accessibility automated tests
- No load/stress tests

---

## UX Copy Rules (V1)

- Never say "free shipping" — shipping is not confirmed in V1.
- Never say "cheapest delivered price" — only "lowest listed price" or "lowest price" (base price).
- Never say "available" for `no_malta_shipping` or `hard_unavailable` rows.
- Do not use "Verifying..." — delivery verification is not active in V1. If hydration state appears, use "Loading prices" only.
- Use "Price unavailable" not "N/A" or "--" for missing prices.
- Freshness labels: "Just updated" (fresh), "Updated recently" (ok), "May be outdated" (stale), "Outdated — click to recheck" (expired).
- Show "From €X" not "€X total" or "€X delivered".
- "Shipping calculated at checkout on Amazon" is the correct caveat for all price rows.

**Hagglezon precedent:** Hagglezon shows prices with no delivery caveat at all. PrezzReali is slightly more honest — it notes shipping is at checkout. Do not add more caveats than this; it kills conversion.

---

## Data Display Rules

- Never display `totalPrice` computed from estimated shipping.
- Always show the `freshnessScore` band for any price older than 30 minutes.
- Unit prices (€/kg, €/L) require a confirmed `packageSize`. Never compute a unit price from an assumed size.
- Currency: always EUR for Malta display. Conversion from GBP/USD uses rates in `product-resolver.js` — these are static and may be stale (G2).

---

## Basket Rules (V1 — base price only)

- **V1 ranking is by `basePrice`**, not `totalPrice`. No confirmed shipping = no totals.
- A "cheapest" label means lowest base price across the four tracked marketplaces.
- "Cheapest" is legitimate when it refers to base price and the label is qualified (e.g. "lowest listed price").
- Do not rank by totalPrice in V1 — it is always null.

**V2 (post Creators API):** reintroduce totalPrice tier ranking. Until then, do not build for it.

---

## Ranking Rules (V1)

**Backend (canonical):** `backend/src/routes/search.js:600–766`

- `relevanceScore` → `basePrice` (cheapest marketplace first)
- Accessories and refurbs are penalized in relevance score.
- `productTier` / `cheapestTotal` tier logic exists in code but is effectively flat in V1 — all products are tier 1 (no confirmed shipping).

**Frontend secondary pass:** `src/lib/searchScoring.ts`

- Must not contradict backend ranking for the unfiltered case.
- Client-side filters may change the visible set, but not the relative order within that set.

**V1: rank by basePrice.** `productTier` becomes meaningful again in V2 when `totalPrice` is available.

---

## Mobile-First Requirement

- All layouts must work at 320px. No horizontal scroll.
- The core compare flow (search → results → affiliate click) must complete at iPhone viewport.
- `useIsMobile` hook breakpoint: 768px (`src/hooks/use-mobile.tsx`).
- Invariant I10 is enforced by `e2e/mobile-iphone.spec.ts`.

---

## Agent Context

When launching an autonomous agent for a task in this repository:

1. Include `docs/AGENT_CONTEXT.md` in the agent's context.
2. State which invariants are in scope.
3. State which known gaps (from `docs/KNOWN_GAPS.md`) are in the path.
4. Instruct the agent to run the invariant tests before and after changes.
5. Instruct the agent to report which files were changed and why.

---

## Verification Lifecycle Truth Rule

Search completion and verification completion are not the same thing.

The UI must distinguish:

- search request completed
- results found
- marketplace/source verification active
- partial verification
- verification timed out
- verification stalled
- verification failed
- verification complete

A progress bar must never continue after verification has reached a terminal state.

A timer must not imply active verification if polling has stopped.

If progress stops at 23/48, the UI must explain why it stopped.

---

## Catalog Search Truth Rules

A zero-result search must never imply market absence unless category coverage is verified and recent.

For every search, the system should distinguish:

- no matches in a covered catalog
- no matches because the category is not covered
- no matches because the category is partially covered
- no matches because candidates were filtered out
- no matches because search normalization failed
- no matches because fallback was blocked by product-type relevance
- no matches because the source/API failed

For queries like `samsung tv`, the app must not return Samsung phones as fallback results. Fallback is allowed only when the fallback product type matches the inferred query intent.

If candidates are excluded by the Malta filter, the exclusion reason must be visible in debug metadata and reflected in user-facing no-result messaging when relevant.

---

## Zero-Result Truth Rule

A zero-result search must never imply that the product does not exist in Malta unless the relevant category, retailers, and sources are covered and recently verified.

The UI must distinguish:

- no result in a verified covered catalog
- no result because the category is not covered
- no result because the catalog is partial
- no result because source ingestion is stale
- no result because search/indexing failed
- no result because only seed/mock data exists

For example, if the user searches `samsung tv` and electronics coverage is missing or partial, the UI must say that electronics coverage is missing or partial. It must not present `0 matches` as a valid market conclusion.

---

## Visual Simplicity Rule

PrezzReali must feel like a precise price utility, not a generic AI SaaS interface.

The UI should be compact, calm, proportional, and decision-oriented.

Visual hierarchy must prioritize:

1. Search
2. Price
3. Retailer
4. Trust/freshness
5. Delivery/stock caveat
6. Secondary filters

The interface must never use visual confidence to compensate for data uncertainty.

A card is good only if the user can understand the offer in under three seconds.
Do not make the interface more beautiful by making it less truthful.

Forbidden patterns:

- Decorative glow/blur effects behind UI elements
- Large h1 headings on functional pages where the user already knows the context
- Action buttons appearing before the data they act on
- Vague progress labels ("some markets still verifying")
- Card grids with excessive vertical gap (> 1.25rem between cards)
- Generic sparkle/magic icons on keyword chips
- AI-sounding copy ("unlock savings effortlessly", "Find Cheapest Price" when cheapest is unverified)

---

## Motion Design Rule

Animations in PrezzReali must clarify state, not decorate uncertainty.

**Motion tokens** (defined in `src/index.css`, used everywhere):

- `--motion-fast`: 120ms — button press, icon swap
- `--motion-base`: 200ms — input focus, filter toggle, badge transition
- `--motion-slow`: 280ms — card entrance, empty-state reveal
- `--motion-stagger`: 35ms per card, capped at 200ms total
- All durations must reference these tokens. No scattered hard-coded values.

**Allowed motion:**

- Search feedback (input border + shadow on focus)
- Result-card reveal with stagger (first card immediate; stagger capped at 200ms)
- Filter application (button active:scale press state)
- Verification progress bar (scaleX only; stops when polling stops)
- Favorite/save confirmation (small scale pulse if implemented)
- Price update highlight (soft opacity pulse, 600–900ms, then normal)
- Empty-state recovery prompt entrance

**Forbidden motion:**

- Fake progress (bar fixed at arbitrary %, e.g. "w-2/3" static)
- Animation looping after polling has stopped
- `animate-pulse` on skeleton rows when `verificationTimedOut` is true
- Animating `width`, `height`, `top`, `left`, `box-shadow` (layout-heavy)
- Decorative animation competing with price readability
- Casino-style flashing, confetti, exaggerated bounces

**Reduced motion:**
`@media (prefers-reduced-motion: reduce)` in `src/index.css` sets all durations to 0.01ms. Every new animation is covered by this block automatically.

**Progress bars:**
Must use `transform: scaleX(n)` + `origin-left`. Never `width: n%`. See `HydrationProgress.tsx`, `VerificationMeter.tsx`.

**Closure rewards, not casino rewards.**
Every useful action creates a small sense of completion:

- Search submitted → immediate button press feedback
- Results found → smooth card reveal with stagger
- Best verified price identified → `row-confirmed` flash
- Filter applied → button press state + list settles
- Verification complete → progress resolves into fixed terminal state
- No results → empty-state slides in, recovery options visible

---

## Snapshot Preservation Rule
A failed hydration attempt must never erase, demote, or overwrite the last confirmed delivered-price snapshot.
The system must store:
- latest attempt
- last confirmed snapshot
These are different truths.
If today's refresh fails but yesterday's delivered price was confirmed, the UI must say:
"Last confirmed yesterday. Today's refresh failed: [reason]."
It must not say:
"Shipping not stated."

---

## Amazon Shipping Truth Rule

"Shipping not stated" is allowed only when the extractor genuinely cannot find stated shipping evidence.

The system must distinguish:

- shipping price stated (`confirmed`)
- free shipping stated (`confirmed`, amount 0)
- shipping included (use `confirmed` with amount 0)
- delivery to Malta not confirmed (`unverified_context` — Malta session failed)
- delivery unavailable (`no_malta_shipping`)
- parser failed — locale pattern missed (`LOCALE_PATTERN_MISS` in debug log)
- shipping not stated (truly no shipping line in DOM)

Amazon IT and ES must be parsed with Italian and Spanish shipping vocabulary, not only English, German, or French patterns:

- IT keywords: `Spedizione`, `Consegna`, `Costi di spedizione`, `Importo spedizione`
- ES keywords: `Envío`, `Entrega`, `Gastos de envío`, `Entrega a Malta`

Shipping values using decimal comma, such as `12,34 €`, must parse correctly as `12.34 EUR`.

A parser failure must not be displayed as if Amazon failed to state shipping. When `shippingOutcome === 'regex_miss'` and delivery block text exists, the debug log must show `shippingFailureReason: 'LOCALE_PATTERN_MISS'`.

The isCrossBorderMalta guard in Pattern A must not suppress a match when the matched keyword (`consegna`, `entrega`) is itself an explicit shipping label. The guard's shipping-label whitelist must include all localized label words.

---

## Amazon HTML Parsing Rule

When extracting semantic content (Malta context, delivery block, buy-box, address strings) from an Amazon HTML response, **never use substring or regex matching on the raw HTML string**. Always parse with cheerio, strip `<script>`, `<style>`, and `<noscript>` first, then scan the resulting DOM text.

**Why this exists** (PR #65 / commit 7ec0608, 2026-05-14): Amazon's inline bootloader JS contains string literals like `'<body'`, `'</body>'`, and full HTML fragments inside templated strings. Naive `html.indexOf('<body')` matched those literals inside the head's `<script>` blocks, so the "skip the JS preamble" heuristic was silently scanning the wrong half of the document. `degradedSessionRate` stayed at 1.0 across 37 hydrations after the first "scan from `<body>`" fix shipped, because the body-start index pointed back into JS code, not the real body.

**Canonical pattern:**

```js
import * as cheerio from 'cheerio';

let slice;
try {
  const $ = cheerio.load(html);
  $('script, style, noscript').remove();
  slice = $('body').text() || $.text();
} catch {
  slice = html;
}
// Now run regex / keyword matching on `slice`.
```

**Forbidden patterns** in any new scrape / validator / parser code:

- `html.indexOf('<body')` to find the body offset
- `html.slice(N)` with a hardcoded "skip the preamble" offset
- Any regex over the raw HTML that targets only the visible content but does not first strip `<script>`, `<style>`, `<noscript>`
- Treating `<body>` as guaranteed to be present, lowercased, or unique in the raw bytes

**Allowed**: cheerio queries (`$('selector').text()`, `$('selector').html()`), or a deliberate full-document scan that explicitly accepts the risk and documents why a DOM parse is too expensive (this should be rare and reviewed).

**Test contract**: every new validator/parser must have a fixture test whose HTML input contains the string `<body` inside a `<script>` block. The test must prove the extractor ignores the JS literal and reads the real body.

---

## CTA Truth Rule

PrezzReali must not claim "cheapest" unless the system can prove the relevant market coverage, availability, delivery, and price freshness.

**Prohibited CTA copy (any variant, any language):**

- "Find Cheapest Price"
- "Cheapest Price"
- Any superlative ("best", "lowest", "cheapest") on the primary search CTA

**Permitted CTA copy:**

- "Compare prices"
- "Check prices"
- "Search prices"
- "Find price"

**Rationale:** The A/B experiment `search_cta_copy` previously served "Find Cheapest Price" to 50% of users (control bucket). This overclaims because:

1. Market coverage is partial — not all EU marketplaces are indexed
2. Shipping to Malta is not always confirmed at search time
3. A product with confirmed shipping can still rank lower than a fresher unconfirmed result

The experiment infrastructure (`src/lib/experiments.ts`) is retained for future truthful copy tests. The "Find Cheapest Price" variant string has been removed from all locale files and must not be reintroduced.

This is invariant I12 in `docs/INVARIANTS.md`.

---

## Dev Deployment Verification Rule

A deployment is not complete until runtime verification passes. `● Ready` in the Vercel build log is a necessary but not sufficient condition.

**Verification steps (in order):**

1. Run `vercel ls` to get the preview URL for the pushed branch.
2. `curl -s -o /dev/null -w "%{http_code}" <preview-url>` must return `200`. If it returns `401`, the URL is password-protected — document it as unverified, do not report success.
3. Verify `staging.prezzreali.mt` is mapped to the `develop` branch preview. If it returns `404`, the domain mapping is broken and must be investigated.
4. For production (`main` → prezzreali.mt): the golden path (search → results → affiliate link) must complete before reporting done.

**Do not claim:**

- "Deployed to staging" if the preview URL returns 401 or 404.
- "Verified at staging" if only the build log was checked.
- "Deployment successful" if the domain mapping is broken.

**Canonical staging URL:** `staging.prezzreali.mt` (maps to `develop` branch)
**Canonical production URL:** `prezzreali.mt` (maps to `main` branch)

**Invariant:** INV-DEPLOY-001 in `docs/INVARIANTS.md`

---

## Runtime Refresh Verification Rule

For UI changes, editing files and passing tests are not enough.

After any visible UI/copy/layout change, the agent must verify the running app.

**Required steps:**

1. Identify the active server/container and the port it is listening on.
2. Confirm the route being viewed is served by the edited source files (not a stale build, not a different branch, not a different path).
3. Restart or rebuild the dev server/container if necessary.
4. Verify the rendered DOM: grep the actual served HTML or use Playwright.
5. Prove old copy is absent from the rendered output.
6. Prove new copy is present in the rendered output.
7. Report: local URL, command, branch, commit, and verification method used.

**Never call UI work complete if the browser still shows the old interface.**

If source files changed but the browser did not, diagnose the root cause:

- wrong branch checked out
- edited a different component than what the route renders
- stale build artifacts (dist/, .next/, build/) being served
- stale container not rebuilt
- service worker or browser cache
- duplicate route with different component
- hot reload silently failed
- wrong port — the browser is hitting a different server

**Invariant:** INV-RUNTIME-001 in `docs/INVARIANTS.md`

---

## Runtime Header Proof Rule

Source tests can prove that a route contains a guard. They do not prove that a running backend emits the expected HTTP headers.

When a change adds, removes, or changes an HTTP header, the agent must classify proof into two separate levels.

### Source proof

Allowed evidence:

- unit tests
- source-presence guards
- route tests that inspect code or mocked responses
- TypeScript / build success

Allowed claim:

- "Header implemented"
- "Header source-tested"
- "Header regression guard exists"

Forbidden claim (without runtime proof):

- "Header verified"
- "Runtime verified"
- "Endpoint returns header"
- "Production emits header"

### Runtime proof

Required evidence:

- a freshly started backend or deployed backend serving the commit under test
- `curl -i` or equivalent HTTP capture showing the header
- port / process custody for local tests
- deployment / commit custody for production tests

Allowed claim:

- "Runtime header verified"
- "Production header verified"

### Required status labels

Use only these:

- `SOURCE-SEALED / RUNTIME-PENDING`
- `RUNTIME-VERIFIED`
- `PRODUCTION-VERIFIED`

### Required curl proof

Local backend:

```bash
curl -si 'http://localhost:5001/<route>' | grep -Ei 'X-|HTTP/'
```

Production backend:

```bash
curl -si 'https://prezzreali.mt/<route>' | grep -Ei 'X-|HTTP/'
```

### Stale runtime constraint

A runtime header check is invalid if the backend process or container started before the commit being tested. The Stale Runtime Rule below applies in full.

The report must state:

- backend URL
- commit under test
- process / container start time or deployment uptime
- exact curl command
- relevant response headers

### Final-report header proof block

Every report that touches a route or header must include:

```text
Runtime header proof:
  Header(s):
  Source proof:
  Runtime proof:
  Status:
  If pending, why:
```

Allowed statuses are the three labels above.

### Examples

Correct:

```text
X-Scraper-Disabled implemented and source-tested. Runtime header proof
pending because no backend was running. Status: SOURCE-SEALED /
RUNTIME-PENDING.
```

Incorrect:

```text
X-Scraper-Disabled verified.
```

**Invariant:** INV-RUNTIME-HEADER-001 in `docs/INVARIANTS.md`

---

## Stale Runtime Rule

A local server or container is not valid proof if it started before the commit being tested.

Before any runtime verification, the agent must confirm:

1. Active process exists on the expected port (e.g. `lsof -i :5001`).
2. Process start time or uptime — compare against the commit timestamp being tested.
3. The branch and commit the process is serving (check working directory, environment, or logs).

If the process started before the commit under test, it is stale. Restart it before using as proof.

**Never claim:**

- "Runtime verified" against a server that predates the commit.
- "Feature works locally" when the local server has not been restarted since the relevant change was committed.
- "Passes" for a UI change when only the source file was verified, not the rendered output of a freshly-started server.

**Restart sequence for backend:**

```bash
pkill -f 'node.*server.js' || true
cd backend && ALLOW_NON_MALTA_EGRESS=true SKIP_DB=true node src/server.js &
# wait for "✓ Backend server running on port 5001"
```

---

## Branch Reconciliation Rule

Do not merge a feature branch into main merely because one commit from it is needed.

Before merging any branch into main, inspect:

1. Full commit list (`git log main..branch --oneline`)
2. Diff stat (`git diff --stat main..branch`)
3. Changed files (`git diff --name-status main..branch`)
4. Tests: are all new tests passing? Do any tests fail?
5. Deployment config: does the branch change `railway.json`, `vercel.json`, `.env.production.example`, or CI files?
6. Unfinished known gaps: does the branch contain half-closed P0/P1 gaps that must not ship?

If only documentation or copy fixes are needed, prefer cherry-pick or a narrow release branch over a full feature-branch merge.

**Never merge a branch into main when:**

- The branch has unfinished P0 work
- The branch adds a deployment config change that has not been reviewed
- Tests on the branch fail
- The branch contains code that contradicts a confirmed invariant

**Cherry-pick is preferred when:** the change is isolated to 1–3 files with no interdependencies. Verify with `git show <sha> --name-only` before cherry-picking.

**Merge is preferred when:** the change spans interdependent files (e.g. component + i18n + test) and the full branch passes the test gate.

---

## Test Custody Rule

A test that proves an invariant must be committed or intentionally deleted.
Untracked invariant tests are not release protection.

Before reporting a test gate as protected, verify:

- the test file is tracked by git (`git ls-files | grep <file>`)
- the test is included in the normal test command (`pnpm test --run`)
- the test passes in the committed state

Never cite an untracked test as durable proof. A passing untracked test is evidence, not protection.

---

## Final Response Format

When completing a task, state:

1. What changed (files and lines)
2. Which tests were run and whether they passed
3. Whether any known gap was encountered or created
4. Whether any invariant was at risk and how it was protected
5. For any route or HTTP header change, the Runtime Header Proof block (see Runtime Header Proof Rule):

```text
Runtime header proof:
  Header(s):
  Source proof:
  Runtime proof:
  Status:        SOURCE-SEALED / RUNTIME-PENDING | RUNTIME-VERIFIED | PRODUCTION-VERIFIED
  If pending, why:
```

Do not pad with commentary, explanations of obvious changes, or suggestions for future work unless asked.

---

## Homepage Truth Rule (V1)

The homepage must sell the product without overstating the data. Competitive model: Hagglezon.

**Forbidden homepage claims:**

- "the real price of Amazon in Malta"
- "real shipping included"
- "cheapest in seconds"
- "guaranteed cheapest"
- "Malta gets overcharged"
- "live catalog" if data is cached, partial, or seeded
- "Malta-deliverable" as a verified percentage
- "delivered price" or "total price" for any row
- Any delivery confirmation claim

**Allowed language:**

- "Compare prices across Amazon DE, IT, FR and ES"
- "Find the cheapest listed price before you buy"
- "Same product — different price on each marketplace"
- "Prices shown before shipping — click through to Amazon for final total"
- "partial catalog" / "tracked ASINs" / "offers checked"
- "last successful refresh"

**Hagglezon standard:** Their homepage says "Compare prices for products across all European Amazon stores". That is the honest bar. Match it or be more specific. Do not go below it in accuracy.

**Standard:** Strong promise. Narrow scope. Visible caveats.

Enforced by `src/pages/Index.test.tsx` (I-COPY-01).

---

## Homepage Stats Truth Rule (V1)

Homepage statistics must describe the truth level of their source.

**The screenshot issue (2026-05-15):** The homepage showed:
- "PARTIAL CATALOG / 5,032 ASINs tracked" ✓ correct
- "DELIVERY STATUS VARIES / 563 offers checked" ✗ misleading — implies delivery was checked
- "REFRESH STATUS UNKNOWN" ✗ misleading — implies a known refresh cycle

These labels must be updated to reflect what the system actually does in V1.

**Correct V1 stat labels:**
- `{N} ASINs tracked` — catalog size (partial label required)
- `{N} prices checked` — number of price rows in DB (not "offers checked" — that implies delivery)
- `Last updated {time}` — when the most recent scrape ran

**Forbidden stat labels in V1:**
- "Delivery status varies" — implies delivery was checked. It was not.
- "Offers checked" — implies delivery/availability was verified. Use "prices checked".
- "Malta-deliverable products"
- "Confirmed Malta deals"
- "Real shipping included"
- "Refresh status unknown" — if unknown, do not show it at all

**Format standard:**
```
PARTIAL CATALOG          PRICES CHECKED         LAST UPDATED
5,032 ASINs tracked      18,400 prices          2 hours ago
```

Enforced by `src/components/HeroStats.test.tsx` (I-COPY-02).

---

## Locale Copy Truth Rule

All supported locales must obey the same truth contract as English.
Translations must not reintroduce overclaims such as:

- guaranteed cheapest
- real price
- real shipping included
- cheapest in seconds
- buy from the cheapest

If a precise safe translation is not available, use a simpler scoped phrase. If no safe phrase exists, fall back to the English scoped phrase.

Enforced by `src/lib/i18n/locales.test.ts`.

---

## Environment Custody Rule

A container rebuild is not runtime verification.

For local Docker verification, the agent must prove:

- Which env file was used to start the container
- Container start time is after the commit being tested
- The served UI/API reflects current source, not a cached build

Rules:

- Missing production secrets must not be bypassed with fake production values in a `.env.production` file
- Prefer a documented dev-safe env file (`backend/.env` or `.env.docker`) for local verification
- Never commit real secrets
- Never use stale containers as proof of a deployment

If `.env.production` is missing and Docker containers cannot start, fall back to the Vite dev server (`pnpm dev`) using `backend/.env` for local verification. Document which runtime was used and why.

---

## Branch Sync Rule

If `main` is ahead of `develop`, do not start new feature work from stale `develop`.

- Fast-forward `develop` to `main` before branching: `git checkout develop && git merge --ff-only main && git push origin develop`
- Fast-forward is safe when `develop` is a strict ancestor of `main`
- If fast-forward is not possible (branches have diverged), reconcile explicitly — do not force-merge
- Never merge stale `develop` into `main` merely to "sync branches" — that creates noise commits and risks reverting main fixes

---

## Port Constitution

Ports are runtime contracts. The agent must not change, auto-select, fallback, or silently substitute ports unless explicitly instructed.

A running service on the wrong port is not valid proof.
A browser screenshot from the wrong port is not valid proof.
A health check from the wrong port is not valid proof.

### Canonical Local Ports

- **Frontend dev server:** `3001`
- **Backend API:** `5001`

Production/deployed URLs must be verified separately and must not be confused with local ports.

### Forbidden Behavior

The agent must not:

- switch from `3001` to `3000` because `3001` is busy
- switch from `5001` to `5000` because `5001` is busy
- let Vite auto-increment to another port
- claim local UI verification from an unexpected port
- leave stale containers running on canonical ports
- test against an old process started before the current commit
- use `localhost` without specifying the port
- treat SSH tunnels, Docker containers, and local dev servers as interchangeable
- verify frontend against one backend while claiming another backend was tested
- change `.env`, Vite config, backend config, or proxy config to use different ports without explicit approval

### Required Port Preflight

Before runtime verification:

```bash
lsof -i :3001
lsof -i :5001
ps aux | grep -E "node|vite|tsx|ts-node|nodemon" | grep -v grep
```

Report must include:

- Frontend expected port / actual process / PID / start time / commit served
- Backend expected port / actual process / PID / start time / commit served
- Docker involved / SSH tunnel involved / port mismatch / stale process detected

### Port Conflict Rule

If a canonical port is occupied:

1. Identify the process.
2. Determine whether it is the intended service and whether it is stale.
3. Stop/restart only if safe.
4. If unsafe, ask for approval.

Do not start the service on another port unless explicitly approved.

### Frontend/Backend Pairing Rule

Frontend and backend verification must state the pair being tested:

```
Frontend:            http://localhost:3001
Backend API:         http://localhost:5001
Frontend API proxy:  /api → http://localhost:5001
```

If the frontend points to a different API base URL, verification is invalid until explained.

### Runtime Proof Rule

For UI verification, the agent must prove:

- URL opened / expected port / actual port
- Rendered forbidden copy absent
- Rendered expected copy present
- Backend API used / timestamp

For API verification:

- Endpoint / expected port / actual port / HTTP status / response evidence / timestamp

### Final Report Format

Every runtime/deployment report must include:

```
Port custody:
  frontend expected:     3001
  frontend actual:
  frontend PID:
  frontend start time:
  backend expected:      5001
  backend actual:
  backend PID:
  backend start time:
  SSH tunnel detected:
  Docker involved:
  stale process found:
  stale process stopped:
  fresh process started:
  port mismatch:
Pairing:
  frontend URL:
  backend URL:
  frontend API base URL:
  pairing valid: yes/no
Runtime proof:
  frontend render:
  backend health:
  forbidden copy absent:
  expected copy present:
Blocked:
Unverified:
```

Enforced by INV-PORT-001 through INV-PORT-005 in `docs/INVARIANTS.md`.

---

## Visual Regression Custody Rule

When brand, layout, spacing, typography, token, or component styling changes, snapshot updates must be deliberate.
Do not blindly update snapshots.
Before committing updated snapshots, verify:

- the visual change matches the intended brand direction
- confirmed and uncertain data remain visually distinct
- mobile layout remains usable
- no old overclaiming copy reappears
- no generic AI-SaaS visual pattern is reintroduced
- no price/trust information is hidden or weakened
  Snapshot updates are acceptance evidence only after review.

---

## Card Proportion Rule

PrezzReali cards must be price-first, not image-first.

**Homepage/recent-offer cards (`CompactOfferCard`):**

- Use `CompactOfferCard` for the `FeaturedDeals` section and any homepage offer grid.
- Image area is fixed around 104px. It must not be `aspect-square` or `aspect-[4/3]`.
- Price and delivery/trust state must be visible without scrolling.
- Cards must support dense scanning: 4 columns at desktop, 3 at tablet, 2 at mobile.
- Empty/partial categories must not produce misleading "confirmed deal" sections.

**Compare page cards (`ProductCard variant="compare"`):**

- Full `ProductCard` is used only where side-by-side marketplace comparison is the goal.
- `aspect-square` image is acceptable on compare cards because the detailed row data below it justifies the vertical space.

A card is acceptable only if the user can identify:

1. product
2. delivered price or price status
3. retailer/marketplace
4. trust/delivery status

within three seconds.

**INV-CARD-001 — Cards are price-first** (see `docs/INVARIANTS.md`)

---

## Homepage Discovery Density Rule

The homepage “Recently checked offers” section is a discovery surface, not a product gallery.

It must prioritize scan density.

At desktop width, the user should see multiple offers at once without scrolling excessively.

Homepage compact cards must:

- use small normalized product images
- show price and trust above secondary actions
- avoid oversized buttons
- avoid gallery-like whitespace
- support at least 4 columns on normal desktop widths when enough products exist

If a card image dominates the offer, the card violates the price-utility purpose.

---

## Product Decision Page Rule

Homepage cards are discovery surfaces. They must not be the final comparison experience.

Clicking “Compare prices” on a product must open the product identity route `/product/:asin`.

A product page must show marketplace-level decision data:

- Amazon.de
- Amazon.it
- Amazon.fr
- Amazon.es
- item price
- delivery price/status
- total delivered price
- confidence
- freshness
- failure reason if incomplete

Forbidden:

- routing product clicks to a generic empty compare search
- showing “0 matches” as the main product-click outcome
- showing another generic card grid instead of marketplace comparison rows

## Worker Lifecycle Rule

Backend workers must not run silently.

Local/dev workers must be explicitly enabled or explicitly disabled.

A disabled worker must log one clear disabled message and must not produce repeated hydration failures.

Production worker startup must be controlled by explicit environment flags.

Required flags or documented equivalents:

- REFRESH_WORKER_ENABLED
- CATALOG_CRAWLER_ENABLED
- PRICE_ALERTS_ENABLED
- SCRAPER_ENABLED

## Headless Worker Bootstrap Rule
Catalog growth and delivery hydration must be operator-controlled headless jobs.
The backend API must remain responsive even when workers are disabled, unavailable, or failing.
Required separation:
- API server: serves users and product pages
- Catalog bootstrap worker: fills/normalizes catalog
- Delivery hydration worker: writes daily OfferSnapshots
- Product pages: read snapshots only
The API server must not block on database connection, catalog bootstrap, delivery hydration, cron startup, or worker completion.
Public user actions must never trigger catalog crawling, scraping, or delivery hydration.
First-time setup must support:
1. catalog bootstrap dry run
2. catalog bootstrap real run
3. delivery hydration dry run
4. delivery hydration capped real run
5. worker status inspection

## Offer Clarity Rule

An offer is not clear unless the UI can distinguish:

- item price
- shipping price
- total delivered price
- delivery confirmed
- delivery estimated
- delivery unavailable
- shipping not stated
- hydration failed
- stale data
- source method

Do not collapse scraper/parser failures into generic user-facing uncertainty.

---

## INV-BUILD-001 — Production build must terminate

The production build must terminate successfully or fail explicitly.

A hanging Vite/build process is invalid release evidence.

No frontend module may start long-running work, polling, workers, servers, intervals, or unresolved build-time network calls at module scope.

---

## Font Dependency Rule

PrezzReali uses system fonts by default.

Remote webfonts are forbidden unless explicitly approved and documented with:

- license source
- performance impact
- privacy/CSP impact
- fallback behavior
- reason system fonts are insufficient

Forbidden by default:

- Google Fonts imports (`fonts.googleapis.com`, `fonts.gstatic.com`)
- runtime dependency on external font CDNs
- unreviewed proprietary or paid font files

Default stack:

```
ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif, "Apple Color Emoji", "Segoe UI Emoji"
```

Typography must support clarity, speed, and trust before brand novelty.

---

## INV-FONT-001 — No unapproved remote font dependency

The runtime CSS must not import remote fonts unless explicitly approved.

The default PrezzReali typography system is system UI.

A remote font import is a release-relevant dependency because it affects:

- performance
- privacy
- CSP
- FOUT/FOIT
- offline resilience

---

## Commit Custody Rule

A milestone is not sealed until all intended source, tests, docs, and governance changes are committed and pushed.

The agent must distinguish:

- implemented but uncommitted
- committed locally
- pushed to origin
- deployed
- runtime verified

A passing test from an uncommitted file is evidence, not protection.

Before finalizing a milestone, the agent must report:

- git status
- commit hash
- files committed
- files deliberately excluded
- untracked files
- origin sync status

Do not cite untracked tests, docs, or source files as durable release proof.

---

## Runtime Data Proof Rule

SPA route `200` is not product proof.

For product-route milestones, runtime verification requires DB-backed rendered product data or a documented product-specific missing state.

A `/product/:asin` route returning the SPA shell proves only routing fallback, not product functionality.

Product-route proof must include:

- product identity
- marketplace rows or product-specific missing state
- absence of generic "0 matches"
- backend `/api/products/:asin` response evidence

---

## Legal & Compliance Pages Rule

PrezzReali ships with three legal pages: `/privacy`, `/terms`, `/affiliate-disclosure`. These are not decorative — they are required by GDPR (Art. 13, 28), the Amazon EU Associates Operating Agreement, and Maltese consumer law.

The Footer must link to all three. The Privacy Policy's "Data Processors" section must list every actually-running third-party processor — no more, no less. Vendor additions/removals must update the policy in the same PR.

When adding any frontend route (`<Route>` in `src/App.tsx`), also add it to the SPA route allowlist in `vercel.json`. Otherwise the route returns HTTP 404 to crawlers, breaking SEO and direct-link sharing — even though the SPA still renders in-browser. This was the cause of the 2026-05-12 legal-pages incident (PR #12).

For complete compliance architecture, sub-processor list, and email DNS records, read `docs/LEGAL_COMPLIANCE.md`.

**Invariants:** INV-LEGAL-001, INV-COMPLIANCE-001, INV-SPA-ROUTE-001, INV-EMAIL-001 in `docs/INVARIANTS.md`.

---

## Sub-Processor Disclosure Rule

The "Data Processors" list in `src/pages/PrivacyPolicy.tsx` is the canonical declaration of who handles PrezzReali user data.

It must always match reality.

A processor listed but not in use is a misrepresentation. A processor in use but not listed is a GDPR Art. 28 omission. Both are P1 compliance gaps.

Current authoritative processors: Railway, MongoDB Atlas, Vercel, Stripe, Sentry, Umami Cloud, Forward Email.

If a PR adds, removes, or switches any analytics, hosting, payment, error-tracking, or email vendor, the Privacy Policy update must be in the same PR. Reject any PR that introduces a new vendor without updating `PrivacyPolicy.tsx`.

---

## Email Forwarding Rule

Published `@prezzreali.mt` addresses (`dpo@`, `legal@`, `hello@`, `support@`) forward via Forward Email (catch-all TXT in Vercel DNS) to a monitored Gmail.

DNS records required:

- `MX @ mx1.forwardemail.net priority 10`
- `MX @ mx2.forwardemail.net priority 10`
- `TXT @ forward-email=saad.lamkadam@gmail.com`
- `TXT @ v=spf1 a mx include:spf.forwardemail.net -all`

Removing or breaking any of these silently kills GDPR data-subject request channels (`dpo@prezzreali.mt`). Failure to respond within one month is a GDPR violation.

Verify with: `dig +short MX prezzreali.mt @1.1.1.1` and a real test email from a non-Gmail sender (Gmail dedupes self-sends).

**Invariant:** INV-EMAIL-001 in `docs/INVARIANTS.md`. Full architecture in `docs/LEGAL_COMPLIANCE.md`.


---

## Branch Drift Rule

Multiple agents and worktrees can be active in this repo at once. Branches can change underneath you between tool calls — `git checkout` may have been issued by another worktree, a hook, or the user's IDE without your knowledge. This is normal; you must defend against it.

### Always confirm branch before edits

Before any non-trivial edit, run `git branch --show-current` in the same bash call where you decide what to edit. Do NOT assume the branch from the last user-prompt context line — it is a snapshot at prompt submit time, not a live value.

### Atomic write-commit-push

For any file change that must persist, use a single bash invocation that does: edit → stage → commit → push. Splitting these across tool calls invites a mid-flight branch flip that wipes your edits.

When the change is large enough that bash heredocs are risky (multi-line JS/TS), use the `Write` tool for the file then a single bash for `git add && git commit && git push`. Never write substantive code via bash heredoc — quoting hell is real and silent on failure (you'll find a 0-byte file).

### Verify writes landed before committing

After editing a file, before staging, run `grep` for an anchor string from your edit. If grep returns nothing, the edit did not persist — DO NOT commit. The Edit tool can silently fail when the file was modified between read and write; the commit will look successful but the diff will be empty or contain only unrelated drift.

### Never `git reset --hard` on a branch with your own uncommitted work

If you need to rebase your branch onto a moved base, use `git merge --ff-only`, `git rebase`, or `git stash` + reset. `reset --hard` over your own work without confirming a stash will silently destroy it.

### Treat unexpected uncommitted changes as another agent's WIP

If `git status` shows files you didn't edit, do NOT include them in your commit. Stash them with a clear message (`git stash push -u <paths> -m "<other-agent>-WIP"`), make your narrow commit, then leave the stash for the originating workstream to recover. Bundling unknown WIP into your PR contaminates blame and can ship untested code to main.

### When a branch flip happens, do not fight it

If you notice `git branch --show-current` returning a different branch than you expect:
1. Snapshot what you have with `git stash push -u -m "before-flip-investigation"`.
2. Identify the active branch and whether it's somebody else's checkpoint.
3. Re-apply your changes on a fresh branch off main rather than trying to reverse the flip.

### Inspect the PR diff before merging the promotion

`develop → main` promotion PRs may carry more than your own work. Run `gh pr diff <N> --name-only` (or `gh pr view <N> --json files`) before merging the promotion PR. If the diff includes files unrelated to your PR, either (a) accept that you're shipping integrated work from develop and confirm those files pass tests, or (b) cherry-pick only your commit to main via a separate narrow branch.

If the PR title says one thing but `gh pr diff` shows another, the branch was contaminated mid-creation — close the PR, fix the branch, reopen.

### Atomic deploy verification

After merging to main, poll `/api/health` for the expected commit hash with a bounded loop (8 attempts × 15s). Do NOT claim "live" until `commitHash` matches AND `uptime < age-of-commit`. The Stale Runtime Rule already enforces this — the Branch Drift Rule adds the commit-hash equality check.

---

## CLI & MCP Inventory

When working in this repo, prefer these over generic alternatives. Authentication is already set up; the user does not need to be prompted for credentials when these are listed here.

### Native CLIs (in $PATH)

| CLI       | What for                                                                                |
| --------- | --------------------------------------------------------------------------------------- |
| `gh`      | All GitHub: PRs, issues, releases, code search, workflow runs. Default for repo ops.    |
| `railway` | Backend env vars + deploys. `railway variables --service malta-price-compare --kv` returns MONGODB_URI, AMAZON_AFFILIATE_TAG_*, SCRAPE_TRIGGER_SECRET, etc. Never echo secrets back to the user. |
| `vercel`  | Frontend deploys + env. `vercel ls` for preview URLs; `vercel env pull` for local .env. |
| `mongosh` | Direct Atlas queries. Use when MCP/script paths are heavier than a one-shot query.     |
| `dig`     | DNS verification — MX, TXT, A records. Used in INV-EMAIL-001 verification.             |
| `curl`    | HTTP-level deploy verification, header inspection (CSP), endpoint smoke tests.         |
| `pnpm`    | Frontend package + script runner. `pnpm test`, `pnpm exec tsc --noEmit`.                |
| `npm`     | Backend package + script runner inside `backend/`. Use `cd backend && npm test`.        |
| `node`    | One-shot scripts; preferred over heredoc for any non-trivial file write.                |

### MCP servers (callable via `mcp__...` tools)

| MCP               | Domain & typical use                                                                  |
| ----------------- | ------------------------------------------------------------------------------------- |
| Vercel            | `list_deployments`, `get_deployment_build_logs`, `get_runtime_logs`. Inspect frontend deploy failures and CSP/runtime errors in production. |
| Sentry            | `search_issues`, `search_events`, `analyze_issue_with_seer`. First stop for any user-visible error.                                          |
| Context7          | `resolve-library-id` + `query-docs`. Authoritative docs for React, MongoDB driver, got-scraping, cheerio, etc. Use BEFORE WebFetch.          |
| Gmail             | Read `support@/dpo@/legal@/hello@` forwarded inbox (Forward Email → saad.lamkadam@gmail.com). Use for GDPR DSAR triage.                       |
| Postman           | Author + test API specs for `/api/*`. Use when redesigning a route's contract.                                                                |
| Notion / Figma    | Project planning / design references. Mostly for human collaboration, not code ops.                                                           |
| filesystem        | Sandboxed file ops outside the cwd. Almost never needed — prefer Read/Write/Edit.                                                             |
| memory            | Cross-session knowledge graph. Use sparingly; CLAUDE.md is the durable source of truth, not the memory graph.                                  |

### Not available / do not use

- `supabase` MCP — Supabase project exists in `supabase/` but is not the production data store. Atlas is canonical (see Project header). Use Atlas/`mongosh` instead.
- Anthropic/OpenAI direct API calls — not part of any current workflow in this repo.
- AWS CLI — no AWS resources directly managed; everything is via Vercel + Railway + Atlas.

### Trigger phrases for the CLI/MCP routing

| User says                          | Reach for                              |
| ---------------------------------- | -------------------------------------- |
| "check the deploy"                 | `vercel` CLI + Vercel MCP `get_runtime_logs` |
| "why did production break"         | Sentry MCP `search_issues`             |
| "what's the URI / env var"         | `railway variables --kv` (backend) or `vercel env pull` (frontend) |
| "check the Atlas catalog"          | `mongosh` with `$MONGODB_URI`          |
| "how do I do X with library Y"     | Context7 MCP                           |
| "any emails to dpo@"               | Gmail MCP                              |
| "is the cron firing"               | `curl https://prezzreali.mt/api/health/workers` + Railway logs |
