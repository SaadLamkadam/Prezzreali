# Changelog

## 1.2.0 - 2026-12-22

- Renamed repository and local project from `malta-price-compare` to `Prezzreali`.
- Replaced dropped Railway proxy with a self-contained Vercel Serverless gateway (`api/v1.js`).
- Added BuyBox-scoped 4-country (`DE`, `IT`, `FR`, `ES`) Amazon EU snapshot with median outlier filtering.
- Added multilingual condition classification (`new`, `refurbished`, `renewed`, `open-box`, `used`) across EN, DE, IT, FR, and ES.
- Decluttered root documentation, removed duplicate lockfiles and template artifacts, and standardized CI on `pnpm`.

## 1.0.0 - 2026-08-14

- Initial public release of PrezzReali frontend, crawler backend, and verification suites.
