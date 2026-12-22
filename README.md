# PrezzReali

[![CI](https://github.com/SaadLamkadam/Prezzreali/actions/workflows/ci.yml/badge.svg)](https://github.com/SaadLamkadam/Prezzreali/actions/workflows/ci.yml)

Cross-border Amazon EU (`DE`, `IT`, `FR`, `ES`) price comparison web application for shoppers in Malta, deployed at [prezzreali.mt](https://prezzreali.mt).

## Truth-First Pricing Invariants

- **BuyBox-scoped extraction:** Parses only primary PDP BuyBox selectors (`#corePriceDisplay_desktop_feature_div`, `#corePrice_feature_div`, `#apex_desktop`, `#priceblock_ourprice`) with cross-market median outlier filtering (`0.55x` to `1.85x`) so accessory carousels cannot pollute product comparisons.
- **Honest shipping states:** Never fabricates Malta postage. Verified delivered totals are displayed only when confirmed; base prices are explicitly marked `checkout-only` when Amazon defers Malta shipping calculation to checkout.
- **Multilingual condition classification:** Separates `new`, `refurbished`, `renewed`, `open-box`, and `used` listings across English, German (`Generaluberholt`), Italian (`Ricondizionato`), French (`Reconditionne`), and Spanish (`Reacondicionado`).

## Architecture

```mermaid
flowchart LR
  A["React 18 / Vite SPA"] --> B["Vercel Serverless API (api/v1.js)"]
  B --> C["4-Store BuyBox Snapshot (api/_catalogSnapshot.js)"]
  B --> D["Live Parallel Amazon DE/IT/FR/ES Fetcher"]
  B --> E["Server-Side Affiliate Redirect"]
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for API routes, caching rules, and security headers.

## Repository Structure

| Path | Purpose |
|---|---|
| `api/` | Vercel Serverless gateway (`v1.js`) and 4-country BuyBox snapshot (`_catalogSnapshot.js`) |
| `src/` | React 18, TypeScript, and Tailwind frontend with 37 Vitest test suites |
| `scripts/` | Build-time static route prerendering (`prerender.mjs`) and release checks |
| `e2e/` | Playwright end-to-end and accessibility audit specs |
| `backend/` | Standalone Express/MongoDB crawler worker for batch ingestion |
| `docs/` | Concise architecture notes (`ARCHITECTURE.md`) |

## Local Development

```bash
git clone https://github.com/SaadLamkadam/Prezzreali.git
cd Prezzreali
pnpm install
pnpm dev
```

## Verification

```bash
pnpm test
pnpm build
```
