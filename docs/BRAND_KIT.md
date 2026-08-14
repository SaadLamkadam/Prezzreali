# PrezzReali Brand Kit

Date: 2026-05-08
Status: PROPOSED — documentation only. Implementation has not yet been applied.

---

## Phase 1 — Theme Audit

Audited surfaces: `src/index.css`, `tailwind.config.ts`, `src/pages/Index.tsx`, `src/pages/Compare.tsx`, `src/components/Header.tsx`, `src/components/Footer.tsx`, `src/components/SearchBar.tsx`, `src/components/ProductCard.tsx`, `public/` brand assets, `package.json`, `docs/UI_UX_VISUAL_COHERENCE_SWOT.md`, `CLAUDE.md`.

### Score table

| Category | Score | Evidence | Problem | Fix direction |
|---|---|---|---|---|
| Trustworthiness | 6/10 | Restrained palette, hairline borders, freshness chips. | The mascot, paper-grain texture, italic display headline ("compare the *real* delivery price") and decorative `bg-primary/8 blur-md` glow behind the search bar push the surface toward "lifestyle brand" rather than "verifier". | Reduce decoration, use a denser receipt-like type texture, and let UI density itself signal precision. Remove blur halos. |
| Visual clarity | 5/10 | Clean grid in `Compare.tsx`, eyebrow labels, tabular numerics. | Compare page stacks search, verification meter, freshness chip, coverage chip, degraded banner, filters, sort, results, and empty states with no priority model. Cards compete with badges for attention. | Establish a strict five-tier hierarchy (search → price → retailer → trust → caveat) and demote any chip that does not change the buying decision. |
| Price-comparison usefulness | 7/10 | `tabular-figures`, `price-display` class, ProductCard with cheapest/pending tiering, Malta-shipping awareness. | Total price, base price, shipping, freshness, and savings sit at similar visual weights inside a card. The "delivered to Malta" promise is not visually anchored to the number it qualifies. | Make the verified delivered total the largest element on each row. Attach the trust micro-label directly under the number. |
| Brand memorability | 6/10 | Mascot is distinctive. PrezzReali wordmark is unique. | Mascot is a 716KB PNG (loaded twice — light/dark), used inconsistently as hero accent, footer micro-mark, and brand anchor. No vector logo. No defined coin/marker icon. | Keep the mascot as a side accent only. Commission an SVG wordmark + a single pictogram (a "✓€" coin or stamped checkmark). |
| Maltese/local relevance | 4/10 | One 🇲🇹 emoji on mobile hero. Footer flags. | Maltese context is currency-only. No use of Malta blue, no nod to Maltese typography (cross/luzzu/sun/limestone), no localized affordance beyond a flag emoji. | Adopt Mediterranean petrol blue as the primary accent and an honest off-white that reads as Malta limestone. Reserve the Maltese cross/coin only as a small mark, never decoration. |
| Simplicity | 5/10 | Editorial token system is well-named. | Too many surface tokens (`ivory`, `parchment`, `stone`, `sand`, `sage`, `forest`, `petrol`) with overlapping roles. Two display fonts (Satoshi + Cabinet Grotesk) loaded from Google Fonts at runtime. Paper grain texture as fixed body background. | Collapse to one neutral background, one surface, one accent, one trust, one warning, one danger, one info. Drop one of the two custom fonts; keep system fallback. |
| Professionalism | 6/10 | Restrained shadows, hairline borders. | Hero h1 uses italic emphasis on a functional page ("compare the *real* delivery price"), which leans editorial-magazine, not utility. `animate-bounce` on the "Live prices below" chevron is gimmicky. `pulse-glow` `infinite` keyframe still defined in tailwind config. | Replace italic flourish with bold weight contrast. Remove infinite animations. Use a single ease curve and a 120/200/280ms ladder. |
| Mobile usability | 7/10 | 320px-aware container, mobile filter drawer, sticky header. | Hero h1 caps at `clamp(... 4.5rem)` which overruns at narrow viewports under heavy paragraph copy. Mascot is a 240KB hero PNG even though hidden on mobile (`hidden lg:block`) — but the 76KB footer mascot still loads. Header has a 64–80px tall surface that consumes vertical real estate. | Cap hero clamp at 3rem on mobile. Lazy-load mascot. Reduce header to 56px on mobile. |
| Emotional stickiness | 5/10 | Mascot adds personality. | The product feels "neutral premium retail", which is a market-share design (anyone can ship this). It does not commit to a lane. | Commit to "Maltese receipt detective": calm, dry, accurate. Use a stamped-receipt aesthetic for the verified-delivered badge instead of pill chips. |
| Anti-AI-template feel | 6/10 | Cabinet Grotesk + Satoshi pairing is not the default shadcn look. | shadcn defaults still leak through `Badge`, `Tooltip`, `Select`, `Alert`. The decorative gradient blur halo (`absolute -inset-1.5 ... bg-primary/8 blur-md`) is a default landing-page cliché. | Replace decorative gradient with a hairline frame + 2px accent rule. Restyle shadcn `Badge` and `Alert` to match the receipt motif. |
| Accessibility/contrast | 6/10 | Light-mode text-on-bg contrast is acceptable. Reduced-motion is not implemented. | No `@media (prefers-reduced-motion)` block in `src/index.css`. `animate-bounce` and `pulse-glow infinite` keep firing for vestibular-sensitive users. `--muted-foreground` (HSL 28 8% 38%) on `--card` (HSL 30 12% 94%) tests near WCAG AA boundary at small body sizes. | Add reduced-motion block. Bump muted text contrast. Audit all `text-muted-foreground/60` usages — these fall below AA. |
| Consistency | 5/10 | Tokens defined, but `border-border/30`, `border-border/40`, `border-border/20`, `text-muted-foreground/60`, `text-muted-foreground/80` appear ad-hoc across pages. | Designers/engineers reach for arbitrary opacity scalars instead of using `border-soft` / `border-hairline` / `text-muted` consistently. Two different button systems (shadcn `Button variant="hero"` and custom `.btn-primary`). | Lock to three border tiers, two text-muted tiers. Pick ONE button system and remove the other. |

### Audit headline numbers

- Overall theme score: **5.6 / 10**
- Strongest: **Price-comparison usefulness (7/10)** — tabular figures, tier-aware ranking, Malta-aware helpers exist.
- Weakest: **Maltese/local relevance (4/10)** — local context is reduced to a flag emoji and currency.

### What is actually good (do not throw away)

- The token-driven system in `src/index.css`.
- The eyebrow type pattern (`label-eyebrow`).
- Tabular figures on price.
- Hairline borders.
- The mascot itself (as a small side accent, not a hero figure).
- The freshness chip pattern.

### What must change

- Remove gradient blur halos and infinite animations.
- Add motion tokens (currently CLAUDE.md references `--motion-fast`/`--motion-base`/`--motion-slow`/`--motion-stagger` but `src/index.css` does not define them — this is an outright contract gap with the project's own motion rule).
- Add `prefers-reduced-motion` block.
- Lazy-load and compress mascot/logo PNGs (each ~700KB).
- Pick one display font (drop one of Cabinet Grotesk / Satoshi).
- Add INV-BRAND-001: visual confidence must match data confidence.

---

## Phase 2 — Brand Kit

### 1. Brand positioning

PrezzReali is the Maltese receipt detective for Amazon EU. It is not a marketplace, not a coupon site, and not a deal aggregator. It is a precise utility that tells a Malta buyer the actual delivered price — or honestly says it cannot. The interface should feel like a calm bookkeeper checking your receipt before you pay: dry, exact, lightly local, and never optimistic about numbers it cannot prove. The brand reads quickly, repeats well, and never inflates weak data with strong design.

### 2. Tagline options

Selected for truthfulness and scope. Each one is defensible against current product capability.

1. **"Know the delivered price."** (recommended primary)
2. "Compare before you click."
3. "Amazon EU prices, checked for Malta."
4. "The clearer way to compare Amazon EU."
5. "See the price that reaches Malta."

Forbidden taglines (all violate product-truth rules):
- "The real price of Amazon in Malta" — overclaims when shipping is unverified.
- "Guaranteed cheapest" — we don't and can't guarantee.
- "Never overpay again" — coupon-spam tone.
- "Find the cheapest in seconds" — implies reliability we cannot promise during hydration.

### 3. Color system

Direction adopted: **"Maltese Receipt Detective"** (proposed palette, evaluated and adjusted).

Adjustments to the suggested palette:
- Slightly darker `--text-muted` in light mode for AA at body sizes.
- Lifted `--border` in dark mode for visible card edges on OLED.
- Added a `--surface-stamp` token for the receipt-style "VERIFIED" stamp area.
- Renamed `coin` → `accent-coin` for clarity (it is never the primary accent).

#### Light mode (final spec)

| Token | Hex | HSL | Usage | Contrast risk |
|---|---|---|---|---|
| `--bg` | `#FAF7EF` | 41 41% 96% | Page background. Limestone off-white. | None on body text. |
| `--surface` | `#FFFFFF` | 0 0% 100% | Result card surface, modal, popover. | None. |
| `--surface-muted` | `#F3EEE3` | 39 36% 92% | Filter shelf, table zebra, footer. | None. |
| `--surface-stamp` | `#FBF6E8` | 47 60% 95% | Background for verified-delivered stamps only. | None. |
| `--text` | `#171717` | 0 0% 9% | Primary body and price. | AAA on `--bg`. |
| `--text-muted` | `#5E5A52` | 36 6% 35% | Secondary text, captions. (Darkened from #68645C for AA at 14px on `--bg`.) | AA at 14px+. |
| `--border` | `#DDD4C4` | 36 25% 82% | Hairline borders, dividers. | n/a |
| `--border-strong` | `#B7AEA0` | 35 14% 67% | Card outlines on stamped rows. | n/a |
| `--primary` | `#0E6F8F` | 195 82% 31% | Primary accent: search button, key links, focus ring. Mediterranean petrol. | AA Large on `--bg`. AA on `--surface` body. |
| `--primary-hover` | `#095A75` | 195 86% 24% | Hover/focus pressed state. | AAA on `--bg`. |
| `--primary-soft` | `#0E6F8F1A` | n/a | 10% tint backgrounds for primary chips. | Background only. |
| `--accent-coin` | `#F5B82E` | 41 90% 57% | Tiny "Best confirmed total" coin marker, savings tag. Never large fields. | Decorative — pair with text, not text-on-coin. |
| `--trust` | `#2F8A5B` | 148 49% 36% | Confirmed Malta delivery badge, success state. | AA on `--bg`. |
| `--trust-soft` | `#2F8A5B1A` | n/a | Trust badge background tint. | n/a |
| `--warning` | `#B7791F` | 35 71% 42% | Stale, partial, estimated, may-be-outdated states. | AA on `--bg`. |
| `--danger` | `#B94A48` | 1 47% 51% | Hard error, no Malta shipping, blocked. | AA on `--bg`. |
| `--info` | `#4E6E8E` | 211 29% 43% | Neutral informational chips, "checkout-only", verifying. | AA on `--bg`. |
| `--muted` | `#E9E2D2` | 39 35% 87% | Disabled controls, inert chip background. | n/a |

#### Dark mode (final spec)

| Token | Hex | HSL | Usage |
|---|---|---|---|
| `--bg` | `#101418` | 213 14% 8% | Page background. Slate-ink. |
| `--surface` | `#171C21` | 210 16% 11% | Card surface. |
| `--surface-muted` | `#20272E` | 210 18% 15% | Filter shelf, footer. |
| `--surface-stamp` | `#1E2932` | 207 25% 16% | Stamped row background. |
| `--text` | `#F4F1EA` | 42 33% 93% | Body text, primary price. |
| `--text-muted` | `#C0B7A8` | 35 16% 70% | Secondary text. (Lifted from #B7AEA0 for AA at 14px on `--bg`.) |
| `--border` | `#3A434D` | 213 14% 26% | Hairline border. (Lifted from #313942 for visible edges.) |
| `--border-strong` | `#5A6571` | 211 11% 40% | Stamp outline. |
| `--primary` | `#39A3C7` | 195 56% 50% | Primary accent. |
| `--primary-hover` | `#5AB6D5` | 195 60% 60% | Hover. |
| `--primary-soft` | `#39A3C71F` | n/a | 12% tint. |
| `--accent-coin` | `#E8B33D` | 41 79% 57% | Coin marker. |
| `--trust` | `#5FBF8F` | 148 41% 56% | Confirmed badge. |
| `--trust-soft` | `#5FBF8F1F` | n/a | Trust tint. |
| `--warning` | `#D6A24A` | 38 62% 57% | Stale/estimated. |
| `--danger` | `#E07070` | 0 65% 66% | Error/blocked. |
| `--info` | `#8FAFD0` | 212 41% 69% | Neutral info. |
| `--muted` | `#262C33` | 213 14% 18% | Disabled control. |

#### Color usage rules

- **Trust hierarchy:** `--trust` is reserved for `shippingPriceSource === 'confirmed'` or `cart-simulated`. Never use it on `inferred`, `estimated`, `checkout-only`, or `missing`.
- **Coin restriction:** `--accent-coin` may only mark "best confirmed total" rows. Never on pending, stale, or estimated rows.
- **Primary restriction:** `--primary` is the action color. Do not use it for ornament or for headings.
- **Warning vs danger:** warning = "data is uncertain" (stale, estimated, partial). Danger = "data is wrong/unavailable" (hard_unavailable, no Malta shipping, blocked).
- **No gradient backgrounds anywhere.** No blur halos. No glows.

### 4. Typography

**Decision: PrezzReali uses system fonts only.** Cabinet Grotesk and Satoshi (both previously loaded from Google Fonts) are removed. Rationale: the product needs speed, clarity, and reliability more than typographic novelty. Remote font dependency adds request cost, FOUT risk, privacy/CSP surface, and offline fragility for almost no product gain. See **INV-FONT-001** and the Font Dependency Rule in `CLAUDE.md`.

The display role is fulfilled by the system stack at weight 700 with tight tracking — modern macOS/iOS and Windows already provide high-quality default UI fonts (San Francisco, Segoe UI Variable). Any future remote font requires explicit approval with documented license, performance, and privacy impact.

| Role | Family | Weights | Usage |
|---|---|---|---|
| Body / UI / Display | System stack (see below) | 400, 500, 600, 700 | All paragraphs, headings, buttons, labels, prices. Display = same family at weight 700 + `--tracking-tight`. |
| Mono ledger | `ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace` | 400, 600 | Receipt-stamp ASIN, debug metadata, the small "verified delivered total" overline. |
| System stack (sans) | `ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif, "Apple Color Emoji", "Segoe UI Emoji"` | — | The full default. No remote font load. |

#### Type scale (clamp-based)

| Token | Value | Use |
|---|---|---|
| `--text-xs` | `clamp(0.6875rem, 0.66rem + 0.1vw, 0.75rem)` | Eyebrow labels, micro-caveats. |
| `--text-sm` | `clamp(0.8125rem, 0.78rem + 0.15vw, 0.875rem)` | Captions, badges, meta. |
| `--text-base` | `clamp(0.9375rem, 0.9rem + 0.2vw, 1rem)` | Body, button text, search input. |
| `--text-lg` | `clamp(1.0625rem, 1rem + 0.3vw, 1.125rem)` | Subheads. |
| `--text-xl` | `clamp(1.1875rem, 1.1rem + 0.5vw, 1.25rem)` | Card title, key prices in lists. |
| `--text-2xl` | `clamp(1.375rem, 1.2rem + 0.8vw, 1.5rem)` | h3, large price in detail card. |
| `--text-3xl` | `clamp(1.625rem, 1.3rem + 1.5vw, 1.875rem)` | h2. |
| `--text-4xl` | `clamp(2rem, 1.5rem + 2vw, 2.5rem)` | Hero-cap (use only on Index hero). |

Hero h1 cap reduced from `clamp(2.25rem, 5vw, 4.5rem)` → `clamp(2rem, 1.5rem + 2vw, 2.5rem)`. The current 72px hero is over-scaled for a price utility.

#### Line heights

- Tight: `1.15` — h1, h2, big prices.
- Snug: `1.3` — h3, h4, card titles.
- Normal: `1.5` — body.
- Relaxed: `1.65` — long paragraphs only (How It Works).

#### Numerics

All prices and savings: `font-variant-numeric: tabular-nums; letter-spacing: -0.005em;`. Already exists as `.tabular-figures` and `.price-display` — keep these classes.

### 5. Spacing and radius

Drop the unused `--space-0`, `--space-32`. Add a 5/14/18 step where needed.

| Token | Value | Use |
|---|---|---|
| `--space-1` | 0.25rem | Hairline gap. |
| `--space-2` | 0.5rem | Inline icon gap. |
| `--space-3` | 0.75rem | Tight padding (badges). |
| `--space-4` | 1rem | Default. |
| `--space-5` | 1.25rem | Card internal section. |
| `--space-6` | 1.5rem | Card padding (mobile). |
| `--space-8` | 2rem | Card padding (desktop). |
| `--space-10` | 2.5rem | Section gap (mobile). |
| `--space-12` | 3rem | Section gap. |
| `--space-16` | 4rem | Major section break (desktop). |
| `--space-20` | 5rem | Hero vertical padding. |

#### Radius

Receipts have square corners. Pull radii down across the board.

| Token | Value | Use |
|---|---|---|
| `--radius-xs` | 2px | Hairline chip, badge. |
| `--radius-sm` | 4px | Input, button, tag. |
| `--radius-md` | 6px | Card, popover. (Down from `0.5rem` / 8px.) |
| `--radius-lg` | 10px | Modal, sheet. |
| `--radius-pill` | 999px | Avatar, status dot only. |

### 6. Component visual rules

#### Search input
- Height: 56px (`h-14`) on desktop, 52px on mobile. Single line.
- Background: `--surface`.
- Border: `1px solid --border`. On focus: `1px solid --primary` + `0 0 0 3px --primary-soft`. No outer glow halo.
- Icon: 16px search icon at left, 12px gutter.
- Clear: small × at right, only when there is text. Never both clear and loader.
- Loader: replaces the × when `isFetching === true`.
- **Forbidden:** decorative blur halo wrapper (`absolute -inset-1.5 ... blur-md`). Remove from `Index.tsx`.

#### Primary button
- Height matches the input it sits next to (56/52).
- Background: `--primary`. Text: white.
- Hover: background `--primary-hover`. No scale.
- Active: 1px translate-y-px, no shadow change.
- Focus-visible: `0 0 0 3px --primary-soft`.
- Label is a verb: "Compare", "Search", "Verify". Never "Find Cheapest" (that's a claim, not an action).

#### Secondary button
- Background: `--surface`. Border: `1px solid --border`. Text: `--text`.
- Hover: background `--surface-muted`. Border: `--border-strong`.
- Used for filters, "Clear filters", "Sort by".

#### Result card (the most important component)
- Background: `--surface`.
- Border: `1px solid --border`. On hover: `1px solid --border-strong`. No shadow change.
- Padding: 1.25rem mobile, 1.5rem desktop.
- Internal grid: image (left, 96–112px) | content (middle, 1fr) | price column (right, fixed).
- The verified delivered total is the largest element.
- Trust micro-label sits directly under the price, not floating elsewhere.
- "Best confirmed total" gets a small `--accent-coin` dot before the price + a hairline left rule (`border-left: 2px solid --accent-coin`).
- "Pending" rows: opacity 0.92, italic "Verifying…" caption under the price slot. No skeleton shimmer once verification has stopped.
- "Stale" rows: warning chip under the price + click-gate.
- **Forbidden:** rotating border, glow, gradient on best-deal rows.

#### Price row (within a card)
- Format: `€123.45` with tabular numerics, `--text-xl` minimum.
- If `totalPrice === null`: render `Price unavailable` in `--text-muted`. Never `--`, `N/A`, `0.00`, or empty string.
- If `shippingPriceSource === 'confirmed' || 'cart-simulated'`: show "Delivered to Malta" caption in `--trust`.
- If anything else: show the trust state literally ("Shipping shown at checkout", "May be outdated", "Stated shipping not found").

#### Trust badge
- Inline, hairline-bordered, 22px tall.
- Style: small filled circle (6px) + label.
- Allowed labels and colors:
  - Confirmed → `--trust`, dot filled.
  - Cart-simulated → `--trust`, dot ringed.
  - Checkout-only → `--info`, dot ringed.
  - Stale → `--warning`, dot filled.
  - Estimated / inferred → `--warning`, dot ringed (never solid).
  - No Malta shipping / blocked → `--danger`, dot filled.
- Never use `--trust` color for non-confirmed states.

#### Warning badge
- Same shape as trust badge.
- Color: `--warning`.
- Used for stale, estimated, partial coverage, may-be-outdated.

#### Verification block (`VerificationMeter`)
- Single horizontal bar, 4px tall.
- Uses `transform: scaleX(n)` + `transform-origin: left`. Never `width: %`.
- Color: `--primary`. Background: `--surface-muted`.
- Above the bar: literal label like "Verified 12 of 24 marketplaces". Never "Some markets still verifying".
- Bar stops moving the instant polling stops. INV-MOTION-001 governs this.
- When `verificationTimedOut === true`: bar fixes at last value, label changes to "Stopped at 12 of 24 — partial result".

#### Empty state
- Centered icon (24–32px) + bold one-line headline + 1–2 line caption + recovery action.
- Headline must name the cause: "No matches in our covered catalog" — not "0 results".
- Always offer a recovery: re-search, broaden filters, or paste an Amazon link.

#### Tabs
- Underlined active tab (2px `--primary`). No filled background.
- Inactive tabs: `--text-muted`.
- Hover: `--text`.

#### Footer
- Background: `--surface-muted`.
- Hairline top border.
- Type: `--text-sm` and `--text-xs` only.
- One small mascot at 24px max as a brand anchor.
- Marketplace flag row is OK; keep flags as actual flag emoji at 14px.

#### Product image placeholder
- Solid `--surface-muted` background.
- Centered "📦" or a flat package SVG at 24px.
- Never a generic shopping cart cliché.

### 7. Logo usage

#### Audit
- `public/prezzreali-logo.png` — 821 KB. Far too large.
- `public/prezzreali-logo-dark.png` — 699 KB.
- `public/prezzreali-mascot-hero.png` — 233 KB.
- `public/prezzreali-mascot.png` — 74 KB.
- No SVG variants. No defined clear-space rule.

#### Recommendation
**Replace, do not retain.** Commission an SVG wordmark + mark.

#### Spec for the designer (text-only — no image generated by this audit)
- Wordmark: "PrezzReali" set in the system sans stack at weight 700, tracking `-0.02em`. Two-tone allowed: "Prezz" in `--text`, "Reali" in `--primary`. Never use the italic-emphasis pattern from the current hero. (Earlier draft of this kit specified Satoshi; that was reverted under INV-FONT-001 — system fonts only.)
- Optional pictogram: a stamped check inside a coin shape — euro-coin ridges hinted at with two short tick marks at 4 and 8 o'clock. Solid `--primary` fill in light mode, solid `--primary` outline in dark mode. Avoid Maltese cross (over-claims a national identity for a private comparison tool).
- Clear space: minimum of `1× cap height` of the wordmark on every side.
- Minimum size: 96px wide for wordmark + mark. Wordmark-only minimum: 80px wide.
- Favicon: pictogram only (no wordmark). 32×32 and 192×192 PNG generated from a master SVG. Apple-touch-icon 180×180.
- Navbar: pictogram + wordmark, 28px tall on desktop, 24px on mobile.
- Forbidden: gradient fills, drop shadows, embossed text, decorative scrolls, italic the wordmark.
- Mascot: keep as a separate optional brand-anchor asset. Not part of the logo lockup. Compress current PNGs to under 40KB and serve as `<picture>` with WebP first.

#### Interim implementation rule
Until SVG assets exist:
- Continue using `prezzreali-logo.png` / `prezzreali-logo-dark.png` BUT with `loading="lazy"` outside the navbar and compress to under 60KB via lossless tooling. The 800KB transfer cost violates the project performance budget.

### 8. Voice and copy rules

Full rules live in `docs/VOICE_AND_COPY_RULES.md`. Summary:

- **Tone:** dry, factual, lightly local, never excitable.
- **Voice:** the bookkeeper, the receipt detective, not the salesman.
- **Forbidden:** "real", "guaranteed", "never overpay", "unlock savings", "best price ever", "in seconds", "magic", "instantly", "smart", "AI-powered", "savings unlocked".
- **CTAs:** verbs, not claims. "Compare", "Verify", "See breakdown".
- **Trust copy:** literal. "Delivered to Malta — confirmed at checkout"; "Stated shipping not found on this listing"; "Last checked 2 hours ago".
- **Empty states:** name the cause. "No matches in our covered catalog."
- **Error states:** name the recovery. "Try a broader term, paste an Amazon link, or wait a moment and retry."

### 9. Motion rules

Implements the motion contract in CLAUDE.md, which currently has no concrete tokens defined in `src/index.css`. This is a pre-existing contract gap — the design system promises tokens that do not exist.

#### Tokens (to be added to `src/index.css`)

| Token | Value | Use |
|---|---|---|
| `--motion-fast` | 120ms | Button press, icon swap, badge state. |
| `--motion-base` | 200ms | Input focus, filter toggle, link hover. |
| `--motion-slow` | 280ms | Card entrance, empty-state reveal. |
| `--motion-stagger` | 35ms | Per-card stagger delay (cap entire stagger at 200ms). |
| `--ease-standard` | `cubic-bezier(0.2, 0.0, 0, 1)` | Default ease. |
| `--ease-emphasized` | `cubic-bezier(0.2, 0.0, 0, 1.1)` | Light overshoot for confirmed-row settle only. |

#### Allowed motion (matches CLAUDE.md "Motion Design Rule")

- Search input focus border + soft shadow (`--motion-base`).
- Result-card reveal with capped stagger (`--motion-slow`, `--motion-stagger`, max 200ms total).
- Filter button active:scale press (`--motion-fast`).
- Verification progress bar (transform: scaleX). Stops on poll stop.
- Favorite/save scale pulse (`--motion-fast`).
- Confirmed-price `row-confirmed` flash (already in tailwind, keep at 1.2s, single iteration).
- Empty-state slide-in (`--motion-slow`).

#### Forbidden motion

- `animate-bounce` on the "Live prices below" chevron (currently in `Index.tsx`). Remove.
- `pulse-glow` infinite (currently in `tailwind.config.ts`). Remove from config.
- Any CSS `transition` or animation on `width`, `height`, `top`, `left`, `box-shadow`.
- Skeleton `animate-pulse` after `verificationTimedOut === true`.
- Decorative gradient blur halo behind the search bar.

#### Reduced motion

`src/index.css` currently has **no** `prefers-reduced-motion` block. Add one that sets all `--motion-*` to `0.01ms` and disables `--ease-emphasized` overshoot.

### 10. Implementation plan

Surgical plan. **NOT YET APPLIED.** Run only when this kit is approved.

#### Files to edit

| File | Change |
|---|---|
| `src/index.css` | Replace `:root` and `.dark` token blocks with the spec from `docs/DESIGN_TOKENS.md`. Add motion tokens. Add `prefers-reduced-motion` block. Drop Cabinet Grotesk import. Drop body grain texture. |
| `tailwind.config.ts` | Remove `pulse-glow` keyframe and animation. Re-export motion tokens as Tailwind theme extension. |
| `src/pages/Index.tsx` | Remove decorative `bg-primary/8 blur-md` halo around `SearchBar`. Reduce hero h1 clamp cap. Replace italic emphasis with weight contrast. Replace `animate-bounce` chevron with static `↓`. |
| `src/components/Header.tsx` | Reduce mobile header to 56px (`h-14`). Lazy-load logo PNGs. |
| `src/components/Footer.tsx` | Reduce mascot to 24px. Use `loading="lazy"`. |
| `src/components/SearchBar.tsx` | Replace shadcn `Input` `border-2` with hairline + focus-ring pattern. |
| `src/components/ProductCard.tsx` | Restructure card to: image / content / price column. Make verified delivered total the largest element. Coin marker for `isBiggestSavings` only when source is confirmed. |
| `src/components/ui/badge.tsx` | Restyle to dot+label hairline pattern. |
| `src/components/compare/VerificationMeter.tsx` | Verify scaleX-only animation. Update copy to literal "Verified N of M". |
| `src/components/compare/CacheFreshnessChip.tsx` | Use new `--warning` token spec. |
| `public/` | Replace logos with SVG (commissioned). Until then, recompress PNGs under 60KB. |

#### Tests to update

- `src/pages/Compare.invariants.test.tsx` — confirm tier 0 styling remains visually distinct from tier 1 when palette changes.
- `src/components/AvailabilityIndicator.test.tsx` — assertions referencing class names.
- `src/components/SearchBar.test.tsx` — focus-ring class assertion.
- `src/components/ProductCard.test.tsx` — DOM structure changes (image/content/price columns).
- New: `src/components/__tests__/brand-tokens.test.ts` — assert that no component imports a hex color directly; everything must go through tokens.
- New: `e2e/visual/brand.spec.ts` — Playwright snapshots at 320, 768, 1440.

#### Visual risks

- shadcn `Badge`, `Alert`, `Select`, `Tooltip` are styled by default tokens. Changing radius from 8 → 6 will subtly alter every tooltip and select. Verify visually.
- `pulse-glow` removal: any component referencing `animation-pulse-glow` will silently no-op. Grep first.
- Reduced-motion: existing `animate-fade-in` declarations will instantly resolve under reduced motion — check no test relies on a transitioning state.
- Logo replacement: navbar layout depends on rendered image height. Lock to `h-9 sm:h-11` until SVG arrives.

#### Rollback plan

- All token changes are in `src/index.css`. Keep current values commented in a `/* legacy tokens 2026-05-08 */` block at the bottom of the file for one release. After two releases without regression, delete.
- Tailwind config change: revert `pulse-glow` keyframe block from git.
- Component changes: each is a self-contained PR that can be reverted independently.

---

## Reference

- `docs/DESIGN_TOKENS.md` — token spec ready to paste into `src/index.css`.
- `docs/VOICE_AND_COPY_RULES.md` — full copy rules.
- `docs/INVARIANTS.md` — see INV-BRAND-001.
- `CLAUDE.md` — Brand Integrity Rule and INV-BRAND-001 are added there too.
