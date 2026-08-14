# PrezzReali Tester Protocol

**Version:** 1
**Status:** Active
**Scope:** All PRs, all agents, all release work in this repository.

---

## Purpose

Protect the live product while allowing fast parallel work.

Every agent acting on this repo operates as a bounded **tester** with a narrow mission, forbidden zones, and a specific proof obligation. No tester may claim PASS without producing evidence: command output, screenshot, API response, log excerpt, or documented manual observation.

This document overrides any generic "looks good" verification habit. If a change has no matching tester type, it does not ship.

---

## Production Principle

PrezzReali v1 is **not a live scraper**. It is a DB-backed Amazon EU comparison site for Malta with:

- workers OFF by default
- product pages backed by stored snapshots
- explicit truth/freshness/confidence labels
- no user-triggered scraping

Every tester operates against this principle. A tester that lets a public route trigger Amazon scraping has failed regardless of test pass status.

---

## Tester Types

### T0 — Custody Tester

**Mission:** prove the branch and workspace are clean before any test or deploy.

**Scope:**

- branch identity
- working tree cleanliness
- absence of accidental files (`.github/` drift, iCloud artifacts, untracked invariant tests)
- origin sync state

**Commands / evidence:**

```bash
git fetch origin
git status --short
git rev-parse HEAD
git log origin/main..HEAD
git log --oneline -5
```

**PASS criteria:**

- correct branch checked out
- no unexpected dirty files
- no accidental workflow/CI drift
- no untracked tests being cited as protection
- workspace matches origin where expected

**FAIL criteria:**

- dirty unrelated files staged
- branch behind origin without intent
- iCloud or editor artifacts present
- untracked invariant tests cited as release protection

**Forbidden:**

- claiming "verified" while uncommitted changes exist
- citing untracked tests as durable proof

---

### T1 — Source Gate Tester

**Mission:** prove source-level integrity.

**Commands:**

```bash
pnpm build
pnpm exec tsc --noEmit
pnpm test --run
cd backend && npm test
```

**PASS criteria:**

- all commands terminate successfully
- `pnpm build` completes (does not hang)

**FAIL criteria:**

- any command non-zero exit
- a hanging build (treated as P1 release blocker per `INV-BUILD-001`)

**Forbidden:**

- skipping a hanging build with `Ctrl+C` and continuing
- treating a successful dev server as equivalent to a production build

---

### T2 — Unit Tester

**Mission:** verify pure logic in isolation.

**Targets:**

- query normalization
- price conversion
- offer classification
- confidence mapping
- freshness policy
- worker lifecycle config
- CTA truth mapping
- enum-to-human-copy mapping

**PASS criteria:**

- table-driven coverage
- explicit edge cases
- deterministic — no network, no DB, no real timers (use injected clocks)

**FAIL criteria:**

- tests that mock the unit under test
- tests dependent on external services

**Forbidden:**

- Playwright
- real Amazon calls
- production URLs

---

### T3 — Contract Tester

**Mission:** prove the seams between layers.

**Critical contracts:**

- hydrator output → snapshot store
- product API → frontend Product page
- search API → Compare page
- worker lifecycle flags → cron / background dispatch
- backend health shape → smoke script
- JSON-LD copy → truth rules

**Invariant examples:**

- every hydration binding branch must be store-admissible
- no binding may emit `availability=UNAVAILABLE` from a failed attempt
- no public route may call scraper dispatch when `backgroundDispatchEnabled=false`
- product route proof requires `/api/products/:asin`, not SPA 200 only

**PASS criteria:**

- the real seam is exercised
- both sides type-check together

**FAIL criteria:**

- both producer and consumer mocked (fake-green)
- contract drift hidden by adapter layers

---

### T4 — Integration Tester

**Mission:** prove components work together with local DB or controlled stubs.

**Targets:**

- `/api/products/:asin`
- `/api/search?q=iphone`
- `/api/products?limit=3`
- `/api/health`
- offer snapshot store + read model
- route handlers under different worker flags

**Modes:**

- `SKIP_DB=true` allowed only for shell / accessibility checks
- DB-enabled required for any product data proof

---

### T5 — Runtime Smoke Tester

**Mission:** prove local runtime behavior on canonical ports.

**Canonical ports (per Port Constitution):**

```
frontend: 3001
backend:  5001
```

**API checks:**

```bash
curl -s http://localhost:5001/health
curl -s http://localhost:5001/api/products?limit=3
curl -s http://localhost:5001/api/search?q=iphone
curl -s http://localhost:5001/api/products/<ASIN>
```

**Browser checks:**

- homepage loads
- compact cards render
- card click → `/product/:asin`
- product page renders product identity
- no generic "0 matches" on product route
- ASIN compare redirects to product page
- text search still works

**PASS criteria:**

- canonical ports observed
- process started after the commit under test
- rendered DOM matches edited source

**Forbidden:**

- port substitution (3000/5000)
- citing a stale dev server (started before commit) as proof

---

### T6 — Production Smoke Tester

**Mission:** prove production is alive after deploy. **Read-only.**

**Command:**

```bash
npm run smoke:production
```

**Must check:**

- homepage
- `/api/health`
- `/api/products?limit=3`
- `/api/search?q=iphone`
- product API for a real production ASIN
- `/product/:asin`
- ASIN redirect
- worker flags FALSE

**Forbidden:**

- DB writes
- Amazon scraping
- hydration triggers
- secrets in logs
- mutation endpoints

---

### T7 — Accessibility Tester

**Mission:** catch serious/critical accessibility regressions.

**Baseline pages:**

- homepage
- compare page
- product page

**Command:**

```bash
pnpm exec playwright test e2e/accessibility.spec.ts
```

**Rules:**

- new serious/critical violations FAIL
- known violations must be documented (`A11Y-001..A11Y-010` in `docs/ACCESSIBILITY_BASELINE.md`)
- suppressions require a ledger entry
- manual keyboard / screen reader testing remains separate

---

### T8 — Visual Regression Tester

**Mission:** prove UI did not visually drift.

**Targets:**

- homepage, compact cards, product page, compare page
- 390px (mobile), 768px (tablet), 1440px (desktop)
- dark mode if present

**Rules:**

- snapshot updates require human review
- "Accept all screenshots" is forbidden
- visual changes must trace to a design lane
- snapshot diffs that hide weakened price/trust info FAIL

---

### T9 — Performance Tester

**Mission:** protect LCP, bundle size, asset weight, runtime speed.

**Checks:**

- logo and hero asset sizes
- bundle size
- Vercel build size
- image dimensions present
- no remote font dependency (`INV-FONT-001`)
- no layout shift

**Future gates:**

- Lighthouse CI
- Core Web Vitals targets
- per-page asset budget
- no above-the-fold image >100KB without justification

---

### T10 — Security / Secret Tester

**Mission:** prevent accidental exposure.

**Commands:**

```bash
grep -R "sk_live\|STRIPE_SECRET\|MONGODB_URI\|JWT_SECRET\|RESEND\|AWS_SECRET" . \
  --exclude-dir=node_modules --exclude-dir=.git --exclude-dir=dist --exclude-dir=build
```

**PASS criteria:**

- zero matches, or matches documented as false positives

**FAIL criteria:**

- secrets in logs, docs, CI, or client bundle
- Railway/Vercel variable values pasted into PR description
- `.env` committed
- unsafe public admin endpoints

---

### T11 — Worker / Scraper Safety Tester

**Mission:** prove no scraper runs unless explicitly authorized.

**Checks:**

- worker flags FALSE in `/api/health`
- `cronEffectivelyDisabled = true`
- `backgroundDispatchEnabled = false`
- no Amazon scrape lines in logs
- no public route calls `searchAllMarketplaces`
- no hydration on user action

**Critical production rule:**

> Workers off means no dispatch, not breaker-protected dispatch.

**Post-deploy log window:** 10–15 minutes with zero Amazon search scrape lines.

---

### T12 — Hydration Tester

**Mission:** controlled proof of scraper / hydration pipeline.

**Modes:**

1. dry-run
2. 1×1 live local/dev DB
3. marketplace-specific probe
4. **never** broad run without a separate release

**Dry-run:**

```bash
cd backend
npm run delivery:hydrate:dry
```

**Live 1×1:**

```bash
SCRAPER_ENABLED=true \
DELIVERY_HYDRATION_ENABLED=true \
HYDRATION_SINGLE_ASIN=<ASIN> \
HYDRATION_SINGLE_MARKETPLACE=DE \
HYDRATION_MAX_JOBS=1 \
HYDRATION_REQUIRE_OPERATOR_ACK=true \
npm run delivery:hydrate:once
```

**PASS examples:**

- exactly one job attempted
- one snapshot written
- failed attempt does NOT become `lastConfirmed`
- CAPTCHA maps to `CAPTCHA_OR_BLOCKED`
- `availability` remains `UNKNOWN`, not `UNAVAILABLE`
- no marketplace expansion

**Forbidden:**

- production Mongo
- broad hydration
- automatic retry
- IT/ES without explicit authorization
- any user-triggered hydration

---

### T13 — Data Truth Tester

**Mission:** ensure prices and delivery labels do not lie.

**Checks:**

- no `totalPrice` shown unless shipping is `confirmed` / `cart-simulated`
- checkout-only rows show no fabricated delivered total
- stale rows are labelled
- confidence is human-readable
- raw failure enums do not leak into default UI
- affiliate CTA does not imply verified cheapest when unverified

**Core question:**

> Would a Malta shopper misunderstand this as a verified delivered total?

If yes — FAIL.

---

### T14 — SEO / Structured Data Tester

**Mission:** ensure JSON-LD and SEO copy do not overclaim.

**Forbidden phrases:**

- "real shipping included"
- "live prices"
- "guaranteed cheapest"
- "Find Cheapest Price"
- "real Malta shipping cost"

**Check:**

```bash
grep -R "live prices\|real shipping\|Find Cheapest Price\|guaranteed cheapest\|real Malta shipping" \
  src backend public index.html
```

**PASS:**

- no active user-facing forbidden copy
- test guards exist for JSON-LD output

---

### T15 — Localization Tester

**Mission:** every locale obeys the same truth contract as English.

**Locales:** EN, MT, IT, FR, ES, DE.

**Checks:**

- no old "cheapest" promise
- no "real shipping" phrase
- "delivery when verified" equivalent present
- no untranslated key visible at runtime
- locale-specific Amazon shipping vocabulary covered in parser tests (IT: `Spedizione`, `Consegna`; ES: `Envío`, `Entrega`)

---

### T16 — Manual UX Tester

**Mission:** act like a skeptical Malta shopper.

**Flow:**

1. land on homepage
2. understand promise within 5 seconds
3. search a product
4. open product page
5. identify the best verified option
6. understand stale / unconfirmed rows
7. click Amazon only when trust is adequate

**FAIL signals:**

- raw enum strings visible
- cards too large
- product table below the fold on mobile
- CTA implies certainty where none exists
- "shipping not stated" hides a parser/block failure

---

### T17 — Mobile Tester

**Mission:** prove usability at realistic widths.

**Breakpoints:** 320, 390, 768, 1440.

**Checks:**

- no horizontal overflow
- product table visible early
- cards not enormous
- CTA reachable
- logo not blurry
- touch targets usable
- filters do not block content

---

### T18 — Observability / Logs Tester

**Mission:** logs show truth and no hidden work.

**Checks:**

- no scraper logs when workers off
- no hydration spam
- no repeated circuit-breaker thrash
- `/api/health` exposes correct worker truth
- uptime reset after deploy
- deployment commit visible if exposed
- `marketplaceBreakers = {}` after leak fix

---

### T19 — Release Manager Tester

**Mission:** decide whether release can ship.

**Requires:**

- T0, T1, T6 green
- worker posture correct
- known gaps documented in `docs/KNOWN_GAPS.md`
- no dirty workspace
- deploy target confirmed
- rollback path known

**Verdicts:**

```
PRODUCTION VERIFIED
PARTIALLY VERIFIED
READY BUT BLOCKED
NOT READY
ROLLBACK REQUIRED
```

---

### T20 — Chaos / Failure Tester

**Mission:** ensure failure states are honest.

**Simulate:**

- backend down
- DB missing
- product absent
- stale product
- scraper blocked
- CAPTCHA
- no Malta delivery
- no affiliate URL
- timeout
- unknown hydrator shape

**PASS criteria:**

- no crash
- no fabricated price
- no generic "0 matches" on product route
- failure reason preserved in debug metadata
- user sees a calm, truthful state

---

## Tester Matrix by Change Type

Every PR must declare which tester types apply.

| Change type        | Required testers                                  |
| ------------------ | ------------------------------------------------- |
| Docs-only          | T0, T1 (light), T19                               |
| Frontend UI        | T0, T1, T2, T5, T7, T8, T13, T16, T17             |
| Backend route      | T0, T1, T3, T4, T11, T13, T18                     |
| Hydration/scraper  | T0, T1, T3, T4, T11, T12, T18, T20                |
| SEO / copy         | T0, T1, T14, T15                                  |
| Deployment         | T0, T5, T6, T18, T19                              |
| Performance        | T0, T1, T8, T9                                    |

---

## Merge Report Template

Every change must include this block in its final report:

```text
Tester Protocol Report

Change type:
  - docs / frontend / backend / hydration / deployment / ops

Tester types applied:
  - T0:
  - T1:
  - T2:
  - ...

Commands run:
  - ...

Evidence:
  - ...

Not tested:
  - ...

Known gaps:
  - ...

Verdict:
  - PASS | PARTIAL | FAIL | BLOCKED
```

---

## Production Smoke Requirement

No production change is complete until:

```bash
npm run smoke:production
```

passes — unless the change is explicitly non-runtime documentation (in which case T19 records the exemption).

---

## Forbidden High-Risk Commit Combinations

Never combine these in one commit:

- CI config + backend runtime behavior
- hydration code + UI redesign
- worker flags + product page changes
- GitHub workflow changes + release code
- production deploy config + scraper logic
- accessibility baseline + unrelated UI refactor

Each pair has a history of mutually masking regressions. Split them.

---

## v1-Specific Hard Rules

These are absolute for PrezzReali v1 and bind every tester:

1. **Workers off means no background dispatch.** Not breaker-protected dispatch — no dispatch.
2. **No fabricated delivered total.** A `totalPrice` requires `shippingPriceSource ∈ {confirmed, cart-simulated}`.
3. **Runtime Data Proof Rule.** SPA 200 on `/product/:asin` is not product proof — `/api/products/:asin` evidence is required.
4. **No user-triggered scraping.** Public routes must not invoke Amazon search/scrape paths.
5. **Snapshot preservation.** A failed hydration attempt must never overwrite the last confirmed snapshot.

---

## Cross-References

- `docs/INVARIANTS.md` — invariant IDs cited above (`INV-BUILD-001`, `INV-FONT-001`, `INV-PORT-001..005`, `INV-RUNTIME-001`, `INV-DEPLOY-001`)
- `docs/KNOWN_GAPS.md` — P0/P1/P2 gap classification
- `docs/PRODUCTION_SMOKE_CHECKLIST.md` — concrete production smoke steps
- `docs/TESTING_GUIDE.md` — test file inventory
- `CLAUDE.md` — operating constitution this protocol extends
