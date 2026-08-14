# Product Page UX Audit — Lane G

**Status:** Observation only. No code changes during the 24–48h observation window.
**Scope:** `/product/:asin` decision view (`src/pages/Product.tsx`).
**Owner:** Lane G design pass.
**Last updated:** 2026-05-09

This document captures readability, hierarchy, and trust-clarity observations on the product decision page. It is design-direction only. Implementation is deferred until after the observation window unless a production bug is found.

---

## 1. Page intent

The product page exists to answer one question:

> "If I want this exact ASIN delivered to Malta, what is the cheapest honest total, from which marketplace, with what trust caveat?"

Everything else on the page is supporting context. The audit grades each region by how directly it serves that question.

---

## 2. Region-by-region observations

### 2.1 Header strip (back link + breadcrumb + H1)

Source: `Product.tsx:404–430`

| Element | Observation | Severity |
| --- | --- | --- |
| Back button | Duplicates browser back; visually competes with breadcrumb. | LOW |
| Breadcrumb `Home / Compare / {title}` | Title can be very long; truncation cap is `max-w-[300px]` which on a wide product title looks abrupt. | LOW |
| H1 (`text-2xl md:text-3xl`) | OK on desktop. On mobile (320–390px) a multi-line ASIN title still pushes the price grid below the fold. | MEDIUM |
| Description paragraph (`generateProductExplanation`) | Generic SEO copy ("PrezzReali helps you compare…"). Pushes the marketplace decision table further down. | MEDIUM |

**Direction:** consider compressing the header into a single dense block on mobile (breadcrumb collapsed, H1 → `text-xl`, description deferred or collapsed). Decision table should be visible within first viewport on iPhone.

### 2.2 Quick stats grid

Source: `Product.tsx:438–468` — three tiles: Best Price / Ships-to-Malta count / "Price Includes Product + Shipping".

| Tile | Observation | Severity |
| --- | --- | --- |
| Best Price tile (success-tinted) | Strong trust anchor when present. Good. | — |
| Ships to Malta count | Useful, but "X of N marketplaces" is ambiguous when N=4. Consider explicit list of which marketplaces ship. | MEDIUM |
| "Price Includes Product + Shipping" | This is a static reassurance label, not data. It looks like a stat but says nothing about THIS product. Reads as filler. | HIGH |

**Direction:**
- Replace the third static tile with a freshness/coverage tile (e.g. "Last verified Xm ago" or "Verified across 4 marketplaces in the last 24h").
- Or reduce to a 2-column block when the static tile would be the only third option.

### 2.3 Verify-with-Amazon CTA + result text

Source: `Product.tsx:470–494`

| Element | Observation | Severity |
| --- | --- | --- |
| "Verify with Amazon" | Verb is good. Button is full-strength even when last verification was 30s ago. | LOW |
| Result strings (success/warning/error) | Inline next to the button — reads as ad-hoc status. After a session of clicks the strip becomes noisy. | MEDIUM |
| Spinner state copy ("Verifying with Amazon…") | Aligned with the verification lifecycle truth rule (Constitution: Verification Lifecycle Truth Rule). Good. | — |

**Direction:** move the post-action result line into a small status pill attached to the row that changed, not the global button row. Global button should reset to idle once the table reflects new state.

### 2.4 "Check other sellers" alert

Source: `Product.tsx:502–527`

| Observation | Severity |
| --- | --- |
| Conditional render only when `unavailableCount > 0` — good. | — |
| Tone is honest ("Amazon's main offer cannot ship…"). Aligned with Amazon Shipping Truth Rule. | — |
| Visually it sits between two information-dense regions, which dilutes the decision table. | MEDIUM |
| Result state (done/error) is implicit — only the button label changes ("Re-check sellers"). | MEDIUM |

**Direction:** consider relocating this CTA inside the affected marketplace row(s) instead of as a page-level banner. Per-row affordance makes the affordance precise (you know exactly which row you're rechecking).

### 2.5 Delivered price comparison table — the core surface

Source: `Product.tsx:529–622`

This is the single most important region of the page. It currently uses a 5-column grid:

```
[140 marketplace] [1fr Item/Ship/Total] [1fr Status] [1fr Badges+freshness] [170 CTA]
```

| Issue | Detail | Severity |
| --- | --- | --- |
| Column 4 (badges + freshness + source + failure) is the densest column and the hardest to skim | Three or four lines of small grey text per row. | HIGH |
| Confidence badge string is shouty | `CONFIRMED_TOTAL`, `DELIVERY_NOT_CONFIRMED`, `SHIPPING_NOT_STATED` — uppercase enum strings leak the internal taxonomy directly into the UI. They are not user copy. | HIGH |
| `freshnessScore` badge stacked next to confidence is redundant when the row also says "Checked 12m ago" two lines down | Duplicate signal in different formats. | MEDIUM |
| `Failure: HYDRATION_PENDING`, `Failure: LOCALE_PATTERN_MISS` — diagnostic codes user-facing | Helpful for debug, but should not be the primary failure label for a buyer. | HIGH |
| "Total" cell renders `—` when null | Correct per Product Truth Rule #1 and #2 (no fabricated totals). However the em-dash gives no recovery hint at the cell level. | MEDIUM |
| CTA "Open on Amazon" is identical for purchasable and non-purchasable rows when an `affiliateUrl` is missing | The non-affiliate fallback opens the canonical Amazon URL, which can be a row whose total we did not confirm. This risks the user clicking through and inferring the unconfirmed price is the price. | HIGH (trust) |
| Mobile layout (`lg:grid-cols-…`) collapses to stacked sections — readable, but the same row can scroll a full screen on a 320px viewport. | MEDIUM |
| Item / Shipping / Total are equally-weighted typographically; only Total is bolded green when present | Total is the answer; Item and Shipping are inputs. Item/Shipping should de-emphasise. | MEDIUM |

**Direction (design intent only):**

1. **Suppress raw enum strings.** Map confidence to plain copy: `Confirmed total`, `Confirmed delivery (total estimated)`, `Estimated`, `Shipping not stated`, `Delivery not confirmed`, `Unavailable to Malta`, `Stale`, `Out of stock`. Keep the enum in `data-*` attributes for tests.
2. **Collapse failure code into human language.**
   - `HYDRATION_PENDING` → "Still verifying"
   - `LOCALE_PATTERN_MISS` → "Couldn't read shipping line — retrying"
   - `STALE` → "Last refresh failed — showing previous result"
   - Internal codes remain available as `title` tooltips and `data-failure-code` for QA.
3. **Separate decision data from diagnostic data.** Decision: marketplace, total, deliveredness. Diagnostic: source, freshness, failure code. Diagnostic should sit behind a "Why this number?" disclosure, not in the primary scan path.
4. **Typographic hierarchy inside the price cell.** Total is the headline. Item + shipping should be one line of muted small text below it: `€42.99 + €5.99 shipping`. This matches the Visual Simplicity Rule.
5. **Tier the CTA.**
   - Confirmed total → primary "Open on Amazon" with affiliate URL.
   - Confirmed delivery, total not yet confirmed → secondary "Open on Amazon" with a small "shipping shown at checkout" caveat.
   - Unavailable / no_malta_shipping → no CTA, just a "Not available to Malta" line. Do not link out.
   - Hydration pending → ghost button "Verifying — try in a moment".
6. **Per-row freshness + recheck.** A small inline "Check this marketplace again" replaces the global "Check other sellers" alert.
7. **Mobile target:** one row should fit in a single screen at 390px without diagnostic disclosure expanded.

### 2.6 SEO content + related searches

Source: `Product.tsx:624–658`

| Observation | Severity |
| --- | --- |
| Generic boilerplate paragraphs about Malta delivery. | LOW |
| Related-search chips are static, not links, and use generic phrasing. | LOW |

**Direction:** SEO content should sit below the table, but consider making related-search chips actual `<Link>` elements to `/compare?q=…` so they have product utility, not just SEO weight. Out of scope for first design pass.

---

## 3. Trust contract checklist (page-level)

| Constitution rule | Status |
| --- | --- |
| Total only shown when shipping is `confirmed` / `cart-simulated` | Met (`Product.tsx:111–117`, `:566–571`) |
| `hard_unavailable` shows null total | Met |
| Em-dash for missing totals, not "Free" or "0" | Met |
| Confidence labels avoid superlatives ("cheapest", "guaranteed") | Met |
| Failure reasons surfaced honestly | Partially met — codes are too raw for end-users (see 2.5) |
| Stale snapshot preserved when refresh fails | Logic exists in classifier (`STALE` branch) but UI says "Stale data" without showing the previous confirmed total. **Snapshot Preservation Rule** says we should expose "Last confirmed yesterday. Today's refresh failed: [reason]." This is currently missing in the row UI. | HIGH |
| Affiliate URL only on purchasable rows | Partially met — fallback to canonical Amazon URL on non-purchasable rows risks misleading clickthrough (see 2.5 #6). | HIGH (trust) |

---

## 4. Severity summary

| ID | Region | Issue | Severity |
| --- | --- | --- | --- |
| G-01 | Quick stats | Static "Product + Shipping" tile is filler | HIGH |
| G-02 | Decision table | Raw enum confidence strings shown to users | HIGH |
| G-03 | Decision table | Internal failure codes shown to users | HIGH |
| G-04 | Decision table | Non-affiliate fallback CTA on unconfirmed rows risks misleading clickthrough | HIGH (trust) |
| G-05 | Decision table | Stale state hides last-confirmed snapshot — violates Snapshot Preservation Rule intent | HIGH |
| G-06 | Header | H1 + description push table below fold on mobile | MEDIUM |
| G-07 | Decision table | Item/Shipping/Total equal weight — Total should dominate | MEDIUM |
| G-08 | Decision table | Diagnostic data competes with decision data in the scan path | MEDIUM |
| G-09 | Verify CTA | Result strings clutter global button row over time | MEDIUM |
| G-10 | Quick stats | "X of N marketplaces" ambiguous; show which | MEDIUM |
| G-11 | Header | Back button duplicates browser back | LOW |
| G-12 | SEO content | Boilerplate paragraphs are generic | LOW |

The four HIGH items (G-01..G-05) are the candidate set for the first implementation pass after the observation window closes.

---

## 5. Component notes (no code yet)

If/when implementation is approved, the cleanest shape is likely:

- `MarketplaceRow` — extracted from the inline `.map` in `Product.tsx:537–620`. Owns: identity column, price column, status column, diagnostic disclosure, tiered CTA. Pure presentation; takes a normalized `ClassifiedOffer` prop.
- `ClassifiedOffer` — a view model returned by an extracted `classifyOffer` that adds `humanLabel`, `humanFailure`, `ctaTier`, `lastConfirmedSnapshot`. Keeps the component free of the `OfferConfidence` enum.
- `ProductHeaderCompact` — replaces the back/breadcrumb/H1/description block on mobile.
- `MarketplaceCoverageStat` — replaces the static "Product + Shipping" tile with a real coverage/freshness number.
- `RowDiagnosticDisclosure` — collapsible panel containing source method, raw confidence enum, raw failure code, last-checked timestamp. Closed by default.

No file changes proposed in this document.

---

## 6. Out of scope for Lane G

Per Lane G boundaries, the following must NOT be touched during this pass:

- `backend/src/services/productHydrator.js`
- `backend/src/scripts/delivery-hydrate-once.js`
- `backend/src/scripts/delivery-hydrate-bindings.js`
- `backend/src/services/offerSnapshotStore.js`
- `backend/src/server.js`
- Railway worker flags
- `.github/workflows`

If the implementation pass needs new data fields (e.g. `lastConfirmedSnapshot` exposure on `MarketplacePrice`), that requires a separate lane and a separate ticket — not a unilateral change here.

---

## 7. Next steps

1. Hold for the 24–48h observation window. Collect screenshots at 320px, 390px, 768px, 1440px.
2. Capture two real-world product cases:
   - All four marketplaces confirmed.
   - Mixed: one confirmed, one stale, one no-Malta, one hydration-pending.
3. Sketch row redesign in Figma/Canva at desktop and mobile breakpoints.
4. Validate copy mapping (enum → human label) against `docs/VOICE_AND_COPY_RULES.md` before implementation.
5. Open implementation ticket with G-01..G-05 as the scope. Lower-severity items deferred.

---

## Post-Freeze Implementation Plan

This section is spec-only. It defines the exact implementation sequence to be followed **after** the 24–48h production observation window closes. No code is to be written, moved, or deleted while this section is being authored. No backend, worker, hydration, scraper, Railway, or Vercel configuration is in scope.

### 1. Create `ClassifiedOffer` view model

- **File:** `src/viewModels/classifiedOffer.ts` (new)
- **Purpose:** translate raw backend offer state (`MarketplacePrice`, confidence enums, failure codes, freshness flags) into the human-facing shape consumed by the product-page row.
- **Output fields:**
  - `humanLabel` — short, scannable label rendered in the row body.
  - `humanDescription` — optional one-line caveat shown beneath the label.
  - `ctaTier` — one of `primary` / `secondary` / `ghost` / `none`.
  - `ctaLabel` — text shown on the action button (or empty when `ctaTier === 'none'`).
  - `diagnosticLabel` — verbose label used only inside the diagnostic disclosure.
  - `failureCode` — raw upstream failure identifier, retained for debug/QA.
  - `humanFailure` — user-facing failure text; never the raw code.
  - `failureSeverity` — `info` | `warn`.
  - `isStale` — true when the row reflects a previously-confirmed snapshot whose latest refresh failed.
  - `isAvailableToMalta` — true when the offer can be purchased and delivered to Malta.
  - `shouldShowPrimaryPrice` — true only when total is honestly displayable per Product Truth Rule #1.
  - `shouldShowDiagnosticDisclosure` — true when there is meaningful diagnostic data behind the row.

The classifier is pure: `(rawOffer) => ClassifiedOffer`. No I/O, no React, no side effects. Easy to unit-test.

### 2. Enum-to-copy mapping

The default row UI must never render the raw enum string. The intended mapping is:

| Raw state                          | Human label                  |
| ---------------------------------- | ---------------------------- |
| `CONFIRMED_TOTAL`                  | Confirmed total              |
| `CONFIRMED_FREE_SHIPPING`          | Confirmed free delivery      |
| `SHIPPING_PRICE_STATED`            | Delivery price found         |
| `SHIPPING_NOT_STATED`              | Shipping not stated          |
| `DELIVERY_NOT_CONFIRMED`           | Delivery not confirmed       |
| `DELIVERY_NOT_AVAILABLE_TO_MALTA`  | Not available to Malta       |
| `CAPTCHA_OR_BLOCKED`               | Could not verify today       |
| `PARSER_FAILED`                    | Could not read delivery line |
| `STALE`                            | Last confirmed result        |
| `UNKNOWN`                          | Status unclear               |

Raw enum strings remain available in `data-confidence` attributes and inside the diagnostic disclosure. They must not appear in the default scan path of the row.

The mapping must be cross-checked against `docs/VOICE_AND_COPY_RULES.md` before the implementation pass starts.

### 3. Extract `MarketplaceRow` component

- **File:** `src/components/product/MarketplaceRow.tsx` (new)
- **Input:** a single `ClassifiedOffer`, plus an optional `onRecheck` callback.
- **Renders:**
  - Marketplace identity (flag, name, domain).
  - Delivered total or the blocking state copy.
  - Human confidence label and optional one-line caveat.
  - Freshness line ("Checked Xm ago" / "Last confirmed yesterday").
  - Delivery status (confirmed / estimated / not confirmed / unavailable / stale).
  - Optional `RowDiagnosticDisclosure` (collapsed by default) carrying source method, raw enum, raw failure code, and last-checked timestamp.
  - CTA in the tier specified by `ctaTier`.
- **Pure presentation.** No data fetching, no react-query calls.

### 4. Replace inline product table rendering in `Product.tsx`

- Map raw marketplace offers through `classifyOffer` once at render time.
- Render one `<MarketplaceRow>` per tracked marketplace.
- Preserve existing `/product/:asin` route behaviour, layout, breadcrumb, JSON-LD, and SEO content.
- Preserve the "no generic 0 matches" invariant — empty / pending / unavailable states are explicit, not collapsed into a generic empty grid.
- Old inline grid markup is deleted in the same commit only after the new component renders parity.

### 5. Replace filler quick-stat tile

The static "Product + Shipping" tile is replaced by a computed verification tile.

- **Inputs:** the offer set on the page.
- **Outputs (one of):**
  - Healthy: `4 marketplaces verified in last 24h`.
  - Mixed: `2 verified · 1 stale · 1 pending`.
  - Degraded: `Verification in progress`.
- **Counts:**
  - confirmed count (rows with honestly displayable totals).
  - stale count.
  - pending / failed count.
  - last-checked-at (max across rows).

No backend changes are required; all inputs already exist on `MarketplacePrice`.

### 6. Fix CTA hierarchy

CTA tier is decided inside `classifyOffer` and consumed by `MarketplaceRow`:

- **Confirmed delivered total** → primary "Open on Amazon" using affiliate URL.
- **Confirmed delivery, total estimated** → secondary "Open on Amazon" with a small "Shipping shown at checkout" caveat.
- **Unavailable to Malta** (`hard_unavailable`, `not_sold_here`, `no_malta_shipping`) → no primary CTA. Plain "Not available to Malta" copy. No outbound link.
- **Failed / pending / stale** → muted ghost CTA ("Verifying — try again soon") or diagnostic-only treatment. No clickthrough that implies authority.
- **Affiliate fallback rule:** if the affiliate URL is missing on a row whose underlying state is *not* fully verified, the row must not render a primary CTA pointing at the canonical PDP. Either render a clearly-secondary "View on Amazon (no commission)" link or omit the action.

### 7. Handle stale / last-confirmed state

Frontend-only pass:

- If the API response already exposes a previously-confirmed total alongside the failed latest attempt, render: "Last confirmed Xd ago. Today's refresh failed: {humanFailure}." Mark with a small `Yesterday's total` badge.
- If the API does not yet expose a `lastConfirmedSnapshot`, **do not fabricate it**. Render an honest fallback: "Today's refresh failed. We're temporarily hiding the previous total until we can re-confirm it."
- A separate backend ticket (see follow-up below) is required to fully satisfy the Snapshot Preservation Rule.

### 8. Mobile header compaction

Responsive target:

- The marketplace decision table must appear inside the first viewport on a 390px mobile when at least one offer exists.
- Reduce oversized H1 styling on `<md` breakpoints (`text-xl font-semibold`, line-clamp 2–3).
- Defer the descriptive paragraph beneath the decision table on mobile, or move it behind an info disclosure.
- Keep the product title fully readable with expand/tooltip when clamped.
- No structural HTML changes required — responsive class adjustments and ordering only.

### 9. Tests for the implementation pass

Planned tests (additive; existing invariant tests must continue to pass):

- `classifyOffer` maps every documented confidence + failure state to its human label and CTA tier (table-driven).
- Raw enum strings do not appear in the default rendered row markup.
- A row with `availabilityStatus === 'no_malta_shipping'` (and equivalents) renders no primary CTA and no outbound link.
- `CAPTCHA_OR_BLOCKED` and `PARSER_FAILED` rows surface human failure text, not raw codes.
- Stale rows use last-confirmed copy only when last-confirmed data is actually present in the response.
- The product page still renders all four tracked marketplaces (DE / IT / FR / ES).
- The page never renders a generic "0 matches" empty state for a valid ASIN.

### 10. Explicit non-goals

- No backend changes in the frontend implementation pass.
- No worker, hydration, scraper, or refresh changes.
- No live scraping triggered from this code path.
- No change to the `/api/products/:asin` response shape unless a separate backend ticket is approved and merged first.
- No edits to `backend/src/services/productHydrator.js`, `backend/src/scripts/delivery-hydrate-once.js`, `backend/src/scripts/delivery-hydrate-bindings.js`, `backend/src/services/offerSnapshotStore.js`, `backend/src/server.js`, Railway worker flags, or `.github/workflows`.

### Backend follow-up ticket

**Title:** Expose `lastConfirmedSnapshot` in `/api/products/:asin`

**Reason:** G-05 (Snapshot Preservation Rule) cannot be fully solved on the frontend alone. When the latest hydration attempt fails for a row that previously had a confirmed delivered total, the API must return both:

- the latest attempt (with its failure code), and
- the preserved last-confirmed snapshot (price, currency, shipping, totalPrice, capturedAt, sourceMethod).

Without this field, the product page can only fall back to honest absence ("temporarily hiding the previous total"), which is correct but weaker than the Constitution's intent.

This ticket is **not** part of Lane G. It must be opened as a separate backend lane with its own scope, tests, and review.

---

Implementation starts only after the 24–48h production observation window closes.
