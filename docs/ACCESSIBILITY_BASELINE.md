# Accessibility Baseline

Owner: Lane E. Status: baseline established 2026-05-09 (first axe run completed).

## Goal

Establish a minimum a11y floor for PrezzReali's three core surfaces so
public-facing claims about usability hold up under automated scrutiny.
This is a credibility floor, not a full WCAG conformance program.

## Scope

| Surface     | Route                  | Reason                                |
| ----------- | ---------------------- | ------------------------------------- |
| Homepage    | `/`                    | Primary marketing + entry point       |
| Compare     | `/compare?q=…`         | Core decision surface                 |
| Product     | `/product/:asin`       | Marketplace decision surface          |

Out of scope: admin routes, donate flow, locale variants, modal/dialog
deep flows. Added when there is a user-facing reason to do so.

## Test

`e2e/accessibility.spec.ts` runs `@axe-core/playwright` against each
surface with WCAG 2.0/2.1 A and AA tags. The suite fails on any
violation whose `impact` is `serious` or `critical`, **except** for
the explicitly cataloged baseline entries below. Every cataloged entry
has a matching allowlist row in the spec; adding one without the
other is forbidden by policy.

Run locally:

```bash
pnpm exec playwright test e2e/accessibility.spec.ts
```

Prerequisite: backend up on `:5001`, frontend on `:3001` (auto-started by
`playwright.config.ts`).

## Severity policy

| axe impact | Treatment                                                |
| ---------- | -------------------------------------------------------- |
| critical   | Fail on new occurrences. Cataloged below if pre-existing.|
| serious    | Fail on new occurrences. Cataloged below if pre-existing.|
| moderate   | Tracked here. Not a blocker. Fixed opportunistically.    |
| minor      | Tracked here. Not a blocker.                             |

A 100%-clean axe report is neither stable across page states nor
sufficient evidence of real a11y quality. We pin the failures that
genuinely block users (missing labels, contrast failures, keyboard
traps, broken landmarks) and leave the long tail to deliberate,
scoped follow-up work.

## Known violations (baseline 2026-05-09)

Every row below has a matching allowlist entry in
`e2e/accessibility.spec.ts`. The IDs are stable references for
cross-linking from PRs and follow-up issues.

| ID        | Page     | Rule           | Impact   | Selector(s)                                                                                                                                                                                                       | Reason deferred                                                                                                  | Owner | Planned fix                                                                                          |
| --------- | -------- | -------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ----- | ----------------------------------------------------------------------------------------------------- |
| A11Y-001  | Homepage | color-contrast | serious  | `h1`, `h1 > span`, `.font-display`, `.lg\:text-3xl`                                                                                                                                                               | Hero heading + display text use brand neutral `#adaba7` on cream `#f9f6f1` (2.12:1, needs 3:1). Intentional in current art direction. | Lane E | Darken hero text token to meet ≥3:1 large-text threshold. Token-only edit; no layout change.        |
| A11Y-002  | Homepage | color-contrast | serious  | `.lg\:text-lg`, `.space-y-4 > p:nth-child(1..3)`                                                                                                                                                                  | Subhead and supporting copy `#c5c1bc` on cream (1.66:1, needs 4.5:1). Same root cause as A11Y-001.                | Lane E | Promote subhead opacity / pick darker neutral token.                                                  |
| A11Y-003  | Homepage | color-contrast | serious  | `input` (search placeholder)                                                                                                                                                                                      | Placeholder color fails 4.5:1 against the cream surface.                                                          | Lane E | Use a stronger placeholder token; do not animate placeholder color.                                   |
| A11Y-004  | Homepage | color-contrast | serious  | `.mb-3 > .label-eyebrow`, `.mt-5`, `.text-muted-foreground\/60`                                                                                                                                                   | Eyebrow + muted helpers using `text-muted-foreground/60`.                                                         | Lane E | Tighten muted-foreground opacity from `/60` to ≥`/85` for body-size copy. Token edit.                |
| A11Y-005  | Homepage | color-contrast | serious  | `.px-3.py-1\.5.bg-secondary\/40:nth-child(1..4)`                                                                                                                                                                  | Trending-keyword chips: foreground on `bg-secondary/40` falls short of 4.5:1.                                     | Lane E | Increase chip text contrast or deepen chip background.                                                |
| A11Y-006  | Homepage | color-contrast | serious  | `.bg-success\/10 > span`                                                                                                                                                                                          | Success badge text on `bg-success/10` tint.                                                                       | Lane E | Use a deeper success foreground or stronger tint.                                                     |
| A11Y-008  | Compare  | color-contrast | serious  | `.rounded`, `.py-4 > .text-muted-foreground\/70`                                                                                                                                                                  | Helper meta-text using `text-muted-foreground/70` on cream (3.16/3.22:1, needs 4.5:1).                            | Lane E | Tighten muted-foreground opacity from `/70` to ≥`/85` for body-size copy. Token edit.                |
| A11Y-009  | Product  | color-contrast | serious  | `.\[\&_p\]\:leading-relaxed` (destructive alert body)                                                                                                                                                             | Error alert text `#bd4947` on tinted destructive bg `#f3e5e0` (4.06:1, needs 4.5:1).                              | Lane E | Darken destructive foreground token, or deepen alert background tint.                                 |


Resolved 2026-05-14 (T5 — contrast token swap, PR #83):
- A11Y-001, A11Y-002, A11Y-003 — Hero h1 / subhead / placeholder: confirmed using `--text` `#171717` and `--text-muted` `#4C4843` on cream; >=4.5:1 verified by axe re-run.
- A11Y-004, A11Y-008 — `text-muted-foreground/60` and `/70` opacity utilities tightened to `/85` across non-decorative usages.
- A11Y-005 — Trending keyword chips: `bg-secondary/40` -> `bg-secondary/70` in `SearchSuggestions.tsx`.
- A11Y-006 — `--trust` token darkened from `#2F8A5B` to `#1F6F3A` (also `--trust-soft`); success badge on `bg-success/10` now >=4.5:1.
- A11Y-009 — `--danger` token darkened from `#B94A48` to `#A13A39`; destructive alert body on `bg-destructive/10` now >=4.5:1.

Resolved 2026-05-12:
- A11Y-007 — `aria-label` added to sort + delivery Select triggers in `src/components/SearchFilters.tsx`.
- A11Y-010 — `--text-muted` darkened from `36 6% 35%` to `36 6% 28%` in `src/index.css`; footer copyright `text-muted-foreground/80` now ≥4.5:1 on cream.

Adding a row requires evaluation. Removing a row is the goal — every
fixed violation should drop both the spec allowlist entry and the
table row in the same commit.

## Manual checks not covered

The axe scan does not catch:

- keyboard-only navigation breakage
- focus order regressions
- screen-reader announcement quality
- reduced-motion compliance beyond static CSS
- color contrast on dynamic states (hover, focus, error)
- form error association under real submission

These require human review. Add them to release verification when a
surface changes meaningfully.

## When this baseline must be re-run

- Any change to a layout primitive (`Header`, `Footer`, `ProductCard`,
  `CompactOfferCard`, `ProductDecisionPanel`).
- Any change to design tokens that affect contrast (`src/index.css`,
  `tailwind.config.ts`).
- Any change to the i18n layer that introduces new visible copy.
- Before any production release.

## Relationship to other invariants

This baseline complements, not replaces:

- I-COPY-01 / I-COPY-02 — homepage truth rules
- INV-CARD-001 — price-first card proportions
- Visual regression suite — layout snapshots

A surface can pass the a11y baseline and still fail the truth rules,
or vice versa. Both gates must hold at release time.
