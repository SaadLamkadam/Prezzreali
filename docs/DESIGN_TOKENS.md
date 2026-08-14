# PrezzReali Design Tokens

Date: 2026-05-08
Status: SPEC ONLY. Not yet applied to `src/index.css`.

This document is the single source of truth for color, typography, spacing, radius, shadow, and motion tokens. Paste verbatim into `src/index.css` when implementation is approved. Tailwind config (`tailwind.config.ts`) extends from these CSS custom properties — do not duplicate values in the Tailwind config.

---

## Light mode

```css
:root {
  /* === Surface === */
  --bg: 41 41% 96%;                /* #FAF7EF — limestone off-white */
  --surface: 0 0% 100%;            /* #FFFFFF */
  --surface-muted: 39 36% 92%;     /* #F3EEE3 — filter shelf, table zebra */
  --surface-stamp: 47 60% 95%;     /* #FBF6E8 — verified-delivered stamp area */

  /* === Text === */
  --text: 0 0% 9%;                 /* #171717 */
  --text-muted: 36 6% 35%;         /* #5E5A52 — AA at 14px on --bg */

  /* === Border === */
  --border: 36 25% 82%;            /* #DDD4C4 */
  --border-strong: 35 14% 67%;     /* #B7AEA0 */

  /* === Primary (Mediterranean petrol) === */
  --primary: 195 82% 31%;          /* #0E6F8F */
  --primary-hover: 195 86% 24%;    /* #095A75 */
  --primary-soft: 195 82% 31%;     /* used with /10 alpha at consumer site */

  /* === Trust / Warning / Danger / Info === */
  --trust: 148 49% 36%;            /* #2F8A5B — confirmed Malta delivery only */
  --trust-soft: 148 49% 36%;       /* used with /10 alpha */
  --warning: 35 71% 42%;           /* #B7791F — stale, estimated, partial */
  --danger: 1 47% 51%;             /* #B94A48 */
  --info: 211 29% 43%;             /* #4E6E8E — checkout-only, verifying */

  /* === Accent coin (decorative, savings only) === */
  --accent-coin: 41 90% 57%;       /* #F5B82E — best confirmed total marker only */

  /* === Inert === */
  --muted: 39 35% 87%;             /* #E9E2D2 — disabled controls */

  /* === shadcn semantic mapping === */
  --background: var(--bg);
  --foreground: var(--text);
  --card: var(--surface);
  --card-foreground: var(--text);
  --popover: var(--surface);
  --popover-foreground: var(--text);
  --primary-foreground: 0 0% 100%;
  --secondary: var(--surface-muted);
  --secondary-foreground: var(--text);
  --muted-foreground: var(--text-muted);
  --accent: var(--primary-soft);
  --accent-foreground: var(--primary);
  --destructive: var(--danger);
  --destructive-foreground: 0 0% 100%;
  --success: var(--trust);
  --success-foreground: 0 0% 100%;
  --input: var(--border);
  --ring: var(--primary);
}
```

## Dark mode

```css
.dark {
  --bg: 213 14% 8%;                /* #101418 */
  --surface: 210 16% 11%;          /* #171C21 */
  --surface-muted: 210 18% 15%;    /* #20272E */
  --surface-stamp: 207 25% 16%;    /* #1E2932 */

  --text: 42 33% 93%;              /* #F4F1EA */
  --text-muted: 35 16% 70%;        /* #C0B7A8 — AA at 14px on --bg */

  --border: 213 14% 26%;           /* #3A434D */
  --border-strong: 211 11% 40%;    /* #5A6571 */

  --primary: 195 56% 50%;          /* #39A3C7 */
  --primary-hover: 195 60% 60%;    /* #5AB6D5 */
  --primary-soft: 195 56% 50%;

  --trust: 148 41% 56%;            /* #5FBF8F */
  --trust-soft: 148 41% 56%;
  --warning: 38 62% 57%;           /* #D6A24A */
  --danger: 0 65% 66%;              /* #E07070 */
  --info: 212 41% 69%;             /* #8FAFD0 */

  --accent-coin: 41 79% 57%;       /* #E8B33D */

  --muted: 213 14% 18%;            /* #262C33 */

  /* shadcn mapping intentionally identical to light — values resolve via tokens */
  --background: var(--bg);
  --foreground: var(--text);
  --card: var(--surface);
  --card-foreground: var(--text);
  --popover: var(--surface);
  --popover-foreground: var(--text);
  --primary-foreground: 213 14% 8%;
  --secondary: var(--surface-muted);
  --secondary-foreground: var(--text);
  --muted-foreground: var(--text-muted);
  --accent: var(--primary-soft);
  --accent-foreground: var(--primary);
  --destructive: var(--danger);
  --destructive-foreground: 0 0% 100%;
  --success: var(--trust);
  --success-foreground: 213 14% 8%;
  --input: var(--border);
  --ring: var(--primary);
}
```

---

## Typography

```css
:root {
  --font-sans: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif, "Apple Color Emoji", "Segoe UI Emoji";
  --font-mono: ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace;

  --text-xs:   clamp(0.6875rem, 0.66rem + 0.10vw, 0.75rem);
  --text-sm:   clamp(0.8125rem, 0.78rem + 0.15vw, 0.875rem);
  --text-base: clamp(0.9375rem, 0.90rem + 0.20vw, 1rem);
  --text-lg:   clamp(1.0625rem, 1.00rem + 0.30vw, 1.125rem);
  --text-xl:   clamp(1.1875rem, 1.10rem + 0.50vw, 1.25rem);
  --text-2xl:  clamp(1.375rem,  1.20rem + 0.80vw, 1.5rem);
  --text-3xl:  clamp(1.625rem,  1.30rem + 1.50vw, 1.875rem);
  --text-4xl:  clamp(2rem,      1.50rem + 2.00vw, 2.5rem);

  --leading-tight: 1.15;
  --leading-snug: 1.3;
  --leading-normal: 1.5;
  --leading-relaxed: 1.65;

  --tracking-tight: -0.02em;
  --tracking-numeric: -0.005em;
  --tracking-eyebrow: 0.14em;

  --weight-regular: 400;
  --weight-medium: 500;
  --weight-semibold: 600;
  --weight-bold: 700;
}
```

Note: PrezzReali uses **system fonts** by default — no remote font dependency. Both `Cabinet Grotesk` and `Satoshi` (Google Fonts) imports are removed. The display role is fulfilled by the system stack at `--weight-bold` with `--tracking-tight`. Rationale: zero network font requests, no FOUT/FOIT risk, no privacy/CSP surface, faster perceived load. See **INV-FONT-001** in `docs/INVARIANTS.md` and the Font Dependency Rule in `CLAUDE.md`. Any future remote font must be explicitly approved with documented license, performance, and privacy impact.

---

## Spacing

```css
:root {
  --space-1: 0.25rem;
  --space-2: 0.5rem;
  --space-3: 0.75rem;
  --space-4: 1rem;
  --space-5: 1.25rem;
  --space-6: 1.5rem;
  --space-8: 2rem;
  --space-10: 2.5rem;
  --space-12: 3rem;
  --space-16: 4rem;
  --space-20: 5rem;

  --card-pad-mobile: var(--space-5);
  --card-pad-desktop: var(--space-6);
  --section-pad-mobile: var(--space-10);
  --section-pad-desktop: var(--space-16);
  --button-pad-y: 0.625rem;
  --button-pad-x: var(--space-5);
}
```

`--space-0` (zero) and `--space-32` (was 8rem, unused) are removed.

---

## Radius

```css
:root {
  --radius-xs: 2px;     /* hairline chip, status dot border */
  --radius-sm: 4px;     /* input, button, tag */
  --radius-md: 6px;     /* card, popover (was 8px) */
  --radius-lg: 10px;    /* modal, sheet */
  --radius-pill: 999px; /* avatar, status dot only */

  /* shadcn compatibility */
  --radius: var(--radius-md);
}
```

---

## Shadow

Shadows are weaker than current. The look is "stamped paper", not "lifted card".

```css
:root {
  --shadow-xs: 0 1px 1px 0 hsl(0 0% 0% / 0.04);
  --shadow-sm: 0 1px 2px 0 hsl(0 0% 0% / 0.05);
  --shadow-md: 0 2px 6px -2px hsl(0 0% 0% / 0.06);
  --shadow-lg: 0 6px 16px -8px hsl(0 0% 0% / 0.10);
}

.dark {
  --shadow-xs: 0 1px 1px 0 hsl(0 0% 0% / 0.30);
  --shadow-sm: 0 1px 2px 0 hsl(0 0% 0% / 0.35);
  --shadow-md: 0 2px 6px -2px hsl(0 0% 0% / 0.40);
  --shadow-lg: 0 6px 16px -8px hsl(0 0% 0% / 0.50);
}
```

---

## Motion

```css
:root {
  --motion-fast: 120ms;
  --motion-base: 200ms;
  --motion-slow: 280ms;
  --motion-stagger: 35ms;

  --ease-standard: cubic-bezier(0.2, 0.0, 0, 1);
  --ease-emphasized: cubic-bezier(0.2, 0.0, 0, 1.1);
}

@media (prefers-reduced-motion: reduce) {
  :root {
    --motion-fast: 0.01ms;
    --motion-base: 0.01ms;
    --motion-slow: 0.01ms;
    --motion-stagger: 0.01ms;
    --ease-emphasized: var(--ease-standard);
  }

  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
```

This block resolves the contract gap noted in `BRAND_KIT.md` (CLAUDE.md references motion tokens that did not exist in `src/index.css` at audit time).

---

## Layout

```css
:root {
  --content-narrow: 640px;
  --content-default: 1024px;
  --content-wide: 1280px;
  --content-gutter-mobile: 1rem;
  --content-gutter-desktop: 2rem;

  --header-height-mobile: 56px;
  --header-height-desktop: 72px;
}
```

---

## Receipt-paper grain

Optional. Default off. The current `body::before` grain is too noisy in dark mode and adds a fixed paint cost on scroll. If retained, restrict to the result-card surface only and gate behind `prefers-reduced-transparency: no-preference`.

```css
:root {
  --receipt-grain-url: url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2'/%3E%3C/filter%3E%3Crect width='200' height='200' filter='url(%23n)' opacity='0.025'/%3E%3C/svg%3E");
}
```

---

## Token deletions (cleanup list)

Remove these from current `src/index.css`:

- `--color-ivory`, `--color-parchment`, `--color-stone`, `--color-espresso`, `--color-charcoal`, `--color-petrol`, `--color-forest`, `--color-sage`, `--color-sand`, `--color-amber`, `--color-amber-soft` — replaced by the new flat token names above.
- `--font-display`, `--font-body` — collapsed into `--font-sans`.
- `--text-5xl` — drop (hero clamp now caps at `--text-4xl`).
- `--space-0`, `--space-32` — unused.
- `--shadow-xl` — unused at the new aesthetic; shadow ladder caps at `--shadow-lg`.
- `--grain` (body-wide) — replaced by `--receipt-grain-url` (component-scoped, optional).

---

## Tailwind extension (sketch)

`tailwind.config.ts` keeps its color/spacing/radius extensions but should:

- Add `transitionDuration` mapping `fast/base/slow` to `--motion-*`.
- Add `transitionTimingFunction` mapping `standard/emphasized` to `--ease-*`.
- Remove the `pulse-glow` keyframe and animation entry.
- Remove `text-5xl` from the `fontSize` map.

Implementation will follow the accompanying `BRAND_KIT.md` Phase 2 §10 plan.
