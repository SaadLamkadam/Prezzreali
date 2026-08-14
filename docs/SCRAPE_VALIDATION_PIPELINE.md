# Scrape Validation Pipeline

How a fetched Amazon page becomes (or fails to become) a stored price row, and
every guard that stops bot-detection pages, fake prices, and corruption from
reaching MongoDB. Canonical path is the refresh worker → `productHydrator.hydrate`,
**not** `product-resolver.js` (that engine is a separate lightweight resolver).

## Pipeline order

A hydration job (`refreshWorker.processHydrationJob`) runs these gates in order.
Any gate that rejects returns `null` (no row stored) or nulls the offending fields.

1. **Failure cache** (`failureCache.js`) — skip `(asin, marketplace)` pairs with a
   recent terminal failure (404, confirmed captcha, active rate-limit). Avoids
   re-hitting known-bad patterns.

2. **Fetch** via `amazonSession.js` got-scraping client — Chrome-matching TLS
   fingerprint, per-session rotation of Chrome/Windows versions, marketplace-
   localized `Accept-Language` / cookies / `Referer`, Malta proxy (or EU egress
   under `ALLOW_NON_MALTA_EGRESS=true` in V1). This is the **stealth** layer.

3. **Bot-detection / cloaked-response check** — `detectCloakedResponse(html)`
   (`productHydrator.js`). Runs **before any parse**. Two layers:
   - Structural markers on the raw string (they legitimately live in
     `<script>` / cookie config): `tiny_body` (<20 KB), `aws_waf`
     (`window.gokuProps`, `awsWafCookieDomainList`), `akamai_interstitial`
     (`/_sec/verify`, `bm-verify=`), `captcha` (`/errors/validateCaptcha`),
     `signin_redirect` (`/ap/signin` without `dp/`).
   - **Visible-text scan on cheerio-parsed DOM** (`<script>/<style>/<noscript>`
     stripped first, per the Amazon HTML Parsing Rule): localized CAPTCHA
     phrases for **EN / DE / IT / FR / ES** and the `Robot Check` title. A
     match returns `reason: 'captcha'` (or `robot_check`).

   On detection: reset the session, record a marketplace failure, cache the
   failed outcome, and **return null** — the row is never parsed or stored.
   The `captcha` reason maps (via `classifyErrorReason`) to a **5-minute**
   retry backoff, vs 30 s for a generic parse failure.

4. **No-title fallback** — if the page has no `#productTitle`, attempt one
   "continue shopping" interstitial click-through; if still no title, treat as
   an unresolved bot challenge and return null.

5. **Availability classification** — `classifyAvailability`. Non-purchasable
   states never get a `totalPrice` (Product Truth Rule 1).

6. **Price extraction** — buy-box-scoped selectors only; per-unit / coupon /
   installment nodes are excluded.

7. **Price validation** — `applyVerificationGuards` + `isPricePlausible`:
   `basePrice` outside **[€0.50, €50,000]** is nulled (`implausible`,
   `needsReverification`). Implausible delivery (>45 days) clears shipping/total.

8. **Row sanity gate** — `sanitizePriceRow` (`priceSanity.js`, INV-SANITY-001):
   `basePrice <= 0` nulls all price fields; `shippingPrice > 60% of basePrice`
   nulls shipping+total and marks the row `suspect`.

9. **Cross-marketplace consistency** — `checkPriceConsistency` +
   `isCrossMarketplaceConsistent` (`refreshWorker.js`): a `basePrice` deviating
   >40% from the median of other recent confirmed markets is flagged `suspect`;
   an extreme outlier (ratio <0.2× or >5× the band) is nulled and re-queued.
   Single-marketplace ASINs fall back to their own price history.

10. **Persist** — only after all gates. `_rawHtml` (cloaked-response canary) is
    stripped before write. Snapshot appended to `price_history` (fire-and-forget).

## What this prevents

| Bad outcome | Stopped by |
| --- | --- |
| Null price stored as valid | Gate 7/8 null the field; row carries no fake price |
| Price from a captcha/error page | Gate 3 (cloaked check) returns null before parse |
| Localized DE/IT/FR/ES captcha misread as a parse miss | Gate 3 visible-text scan (this change) |
| Price from wrong listing / per-unit node | Gate 6 buy-box scoping + Gate 9 consistency |
| Impossible price (€0, €9999) | Gate 7 `isPricePlausible` [€0.50, €50k] |

## 2026-06-10 change — localized bot detection

`detectCloakedResponse` previously matched **English-only** challenge strings via
raw `html.includes()`. The four target marketplaces are DE/IT/FR/ES and serve
challenges in the marketplace locale, so a localized CAPTCHA fell through to the
generic "no title" path and was classified `parse_failure` (30 s backoff) instead
of `captcha` (5 min backoff) — meaning we re-hit an already-gated marketplace ~10×
faster, deepening the block and raising the corruption window.

This change adds DE/IT/FR/ES CAPTCHA phrases and moves the visible-text match onto
cheerio-parsed DOM text (scripts stripped), so a `<body`-literal or challenge
phrase embedded in Amazon's bootloader JS can no longer cause a false positive.

### Metrics

There is no synthetic before/after corruption number here — that requires a
production sample and would be fabricated otherwise. The real signals to watch
post-deploy, all already emitted:

- `recordFailedOutcome(..., 'captcha_confirmed')` counts (worker metrics) — should
  rise for DE/IT/FR/ES as previously-misclassified localized captchas are now
  labelled correctly.
- `reason` distribution from `classifyErrorReason` on `/api/admin/telemetry/worker`
  — expect `captcha` share up, `parse_failure` share down on those marketplaces.
- `degradedSessionRate` and circuit-breaker trip rate — expected to fall as the
  5-minute backoff replaces the 30-second one on real blocks.
