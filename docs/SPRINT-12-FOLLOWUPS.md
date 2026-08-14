# Sprint 12 — Forward-Looking Backlog (Decision-Required)

> **Status**: Documented, not started. The items here are deliberately not
> shipped because they require a product / business decision that
> shouldn't be made unilaterally inside an implementation sprint.
>
> Sprints 9, 10 and 11 closed the verification UX, the trust-loop
> measurement, and the resilience gaps respectively. After 30 days of
> live data from Sprint 10's `data_quality_daily` rollups, the team will
> have enough information to choose between the strategic options below.

---

## The two decisions that need a human

### 1. When does the homepage trust line go live?

`/api/stats` already exposes the operational numbers. The trust-line
copy is:

> **"Last 30 days: N clicks · X% matched Amazon checkout within €Y."**

That copy is meaningless without the price-mismatch signal — and Sprint
10 only captures *what the user saw*, not *what they paid*. To finish
the loop we need either:

- **(a) Survey-driven mismatch signal.** A 1-question micro-survey
  triggered by the referrer header back from amazon.de/.it/.fr/.es,
  asking "did the price match?". Even at 5–10 % response rate the
  sample is good enough to compute a 95-confidence figure.
- **(b) Order-confirmation parsing.** Users opt into forwarding their
  amazon.* order confirmations to a dedicated mailbox; we parse the
  totals and match against `clickthrough_observations` by ASIN +
  approximate timestamp. Higher signal, lower opt-in rate, GDPR-heavy.

**Recommendation**: ship (a) first. It's a 2-day build (one hosted
form, one inbound webhook). Threshold the trust line to publish at 95 %
match rate; until then publish the *evidence-of-measurement* copy:

> "We measure every click against Amazon checkout. 30-day match rate:
>  92% (1,247 sampled clicks)."

That's *more credible* than a 95% absolute claim with no evidence.

### 2. How do we ship the moat without retailer integration AND without an extension?

**Two durable constraints (do not relitigate):**
- No Maltese retailer comparison — small-market backlash risk.
- No browser extension — surface area without surface promise.

The strategic moat lives entirely on what we already have: the honest
positioning, the trust-loop measurement, and the existing surface.
"Compounding the moat" means *making the existing thing better*, not
*adding new things*.

**Honest positioning** — the product is, and should be, **"the cheapest
Amazon EU marketplace for Malta delivery"**. Marketing copy should
never imply we compare *retailers*; we compare *Amazon marketplaces*
for Malta delivery. Drop "4 stores" framing in favour of "DE/IT/FR/ES
marketplaces, ranked by total delivered cost to Malta".

**Three compounding moves** (in order of leverage, none of them new
surfaces):

1. **Email price-watch alerts** — `ProductAlertSignup` component
   already exists. Wire it end-to-end: user submits ASIN+threshold,
   daily worker compares `search_cache` against thresholds, fires
   email when triggered. Each subscriber is a returning user; the
   loop pays compound interest.

2. **Programmatic SEO long-tail pages** — every ASIN in the catalog
   gets `/cheapest-amazon-for-{slug}-in-malta` with server-rendered
   meta + OG tags pulled from `search_cache`. Massive discovery
   surface, queries we already index, no new scrape budget.

3. **Trust-line publication** — `data_quality_daily` is collecting
   data already. Build `/about/data-quality` (read-only, public) and
   the homepage line. Evidence-of-measurement copy works at any
   match rate; absolute "94%" claim publishes when ready.

---

## Mechanical follow-ups (no decision required)

These pieces shipped components that aren't fully wired everywhere.
They're isolated, low-risk changes that any engineer can pick up.

### S10.6 — Wire StaleClickGate everywhere

`src/components/StaleClickGate.tsx` exists and is wired into the
desktop "Open on Amazon" button. The same wrap should be applied to:

- The mobile stacked-card "Buy now" button in
  [PriceComparisonTable.tsx](../src/components/PriceComparisonTable.tsx)
- The "Open on Amazon" button on the product detail page
  [Product.tsx](../src/pages/Product.tsx)
- Any future affiliate-emitting CTA (e.g. share-link landing pages)

Pattern is identical to the desktop integration — wrap the existing
`<Button asChild><a href={url}>...</a></Button>` in
`<StaleClickGate cacheAgeSeconds={...} href={url}>{({ onClick }) => ...}</StaleClickGate>`
and pass `onClick` through to the anchor.

### Public /about/data-quality page

`data_quality_daily` is being written by the Sprint-10 cron. Build a
public page that reads the last-30-days roll-up:

- Daily total clicks
- Cache age distribution at click time (already in observations)
- Inferred-free-shipping FP rate (alert threshold 2 %)
- Per-marketplace click split (DE/IT/FR/ES)

Endpoint: `GET /api/data-quality/last-30-days`. Read-only, no auth
required (the whole point is public credibility), 60 s in-process memo
to avoid a thundering-herd on the rollup collection.

### Persistent telemetry for the worker

Sprint 6 in-process counters are flushed to `cache_metrics_hourly`
every 5 min (Sprint 8). The worker's circuit-breaker and rate-limit
events go to `pino` logs only. A small extension would be:

- Counter for "consecutive WAF responses per marketplace" → flush to
  `worker_metrics_hourly`.
- Daily summary of worker uptime / refresh success rate per tier
  (broad / narrow).
- Surfaces on the operator telemetry endpoint as a worker-health card.

Not urgent — the existing log stream is queryable in any log viewer —
but it would make the daily ops review meaningfully faster.

---

## What we're explicitly NOT doing

- **Maltese retailer comparison (Scan, Forestals, MaltaPark, etc.).**
  Permanent constraint, not a "later" item. Malta is a small market;
  publicly comparing local retailers against Amazon generates real
  brand backlash. The product compares Amazon EU marketplaces for
  Malta delivery — that's the honest positioning to lean into, not
  apologise for. Marketing copy never implies retailer comparison.
- **Browser extension.** Permanent constraint. Surface area without
  surface promise; per-Amazon-redesign maintenance; expands the
  brand without compounding the core narrow positioning. Distribution
  comes from SEO, trust-line evidence, and price-watch retention —
  not from a Chrome Web Store install.
- **Multi-region scraper rotation.** Amazon WAF has clearly tightened;
  the answer is *not* to fan out across more IPs (a losing arms race)
  but to rely on the cache-ahead architecture to absorb scrape
  failures. Sprint 11 made this resilient enough that a 30-min outage
  is a banner, not a downtime.
- **Login / accounts for the public site.** Personalisation is a
  product complexity tax; price-watch alerts (the only feature that
  needs identity) are email-driven and don't need a session.
- **Real-time price-drift on every click.** Tempting and probably
  technically feasible (background fetch of the user's clicked Amazon
  page), but ToS-grey and would invalidate the resilience gains in
  Sprint 11. Stay with the daily aggregator.

---

## Definition of "done" for the post-cache-ahead work

When all of the following are true, this body of work has shipped its
strategic outcome:

- [x] Cache-ahead-of-demand serves hot queries in < 1 s.
- [x] Worker keeps queries warm independently of user traffic.
- [x] User sees one unified verification signal, not four.
- [x] Click-through observations capture what the user trusted.
- [x] Daily aggregator writes data-quality summaries.
- [x] Stale-click gate intercepts clicks on data older than 30 min.
- [x] Inferred-free-shipping FP rate is monitored with an alert.
- [x] Hot path is read-only; scrape failures degrade gracefully.
- [x] Mobile polling respects user device constraints.
- [x] Self-DoS guard caps client fan-out.
- [x] Public `/about/data-quality` page live (route + backend endpoint
      shipped 2026-05; awaits 30 days of accumulated rollups).
- [ ] Homepage trust line live (gated on ≥ 95 % match rate, or
      evidence-of-measurement copy as a stepping stone).
- [x] Email price-watch alerts wired end-to-end. Resend provider
      integrated (free tier, 3k emails/month). Set
      ALERTS_EMAIL_PROVIDER=resend + RESEND_API_KEY +
      ALERTS_FROM_EMAIL to go live; otherwise falls back to stub.
- [x] Programmatic SEO long-tail pages — `/cheapest-amazon-for-{slug}-
      in-malta` served via backend SSR proxy (vercel.json rewrite to
      Railway `seoLandingPages.js` with rendered meta + JSON-LD). Sitemap
      entries emitted from `sitemap.js`.
- [x] Marketing copy audit: "4 stores" / "4 marketplaces" verified
      absent from `src/` (grep returns 0) — confirmed 2026-05-14.

The unchecked items are the real Sprint 12. Make the human decisions
first; the implementation follows in days, not weeks.
