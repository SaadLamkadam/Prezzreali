# Set-and-Leave Product Gap Analysis

Date: May 1, 2026  
Scope: What remains before PrezzReali can be treated as a product that can run unattended for normal traffic, recover from expected scraper/API failures, and require only periodic operator review.

## Method

This review builds on:

- `docs/UI_UX_VISUAL_COHERENCE_SWOT.md`
- `docs/SCRAPER_FALLBACK_COHERENCE_SWOT.md`
- `OPS.md`
- `BASELINES.md`
- `TRUTH_REGISTRY.md`
- current frontend/backend code paths

Verification performed locally during this pass:

- `npm run build` from repo root: passed.
- `npm test -- --runInBand` from `backend/`: passed, 327 tests.

Limitations:

- No production scraping was run.
- No live deploy, canary, email, Stripe, or Amazon Associates verification was run.
- Worktree contains active in-progress changes, so this is a current-state gap analysis, not a release certification.

## Definition: “Set-and-Leave”

A set-and-leave product is not bug-free. It is stable enough that:

1. A user can complete the main value path without assistance.
2. Known external failures degrade honestly instead of breaking trust.
3. Operators receive alerts before user trust or revenue is materially harmed.
4. Deploys are gated by repeatable checks.
5. Recovery instructions are documented and executable by someone other than the original builder.

For PrezzReali, the minimum set-and-leave loop is:

Search product -> see trustworthy Malta-delivered comparison -> click the right Amazon marketplace -> affiliate attribution preserved -> worker keeps data fresh -> canary alerts if the loop breaks.

## Current Readiness Snapshot

### Green / Mostly Ready

- Frontend production build passes.
- Backend test suite passes.
- Query validation, hydration invariants, affiliate config fail-fast tests, scraper parsing tests, queue tests, and worker metric tests exist.
- ProductCard now exists and replaces the earlier empty-component blocker.
- Backend has real health/readiness checks, including Mongo ping.
- Worker has retry, stuck-job reclaim, terminal verification writeback, and per-marketplace concurrency caps.
- Search flow has cache, catalog, live scrape, stale-cache, and Amazon-search fallback modes.
- Ops docs exist and include canary, smoke, baseline, and runbook guidance.

### Yellow / Needs Completion Before “Set and Leave”

- The fallback/trust contract is still partially implicit. `VerificationTier` exists in frontend types, but it is not yet consistently populated and consumed end-to-end.
- Marketplace partial failure metadata is not fully surfaced in user-facing UI.
- Production topology in `OPS.md` still has owner-fill gaps for backend host, Mongo hosting, logs, and access.
- Canary and alerting are documented, but live secrets/workflow status were not verified in this pass.
- Current docs include older Docker/K8s summaries that describe legacy `/api/discover` paths and may confuse real ops.
- Frontend has many useful states, but the compare page still needs a final visual/UX pass after ProductCard integration.

### Red / Blocks True Unattended Operation

- No verified live production runbook values: backend host, Mongo host, log destination, and access owner are still not concrete in `OPS.md`.
- No proof from this pass that the production canary is configured and sending alerts.
- No explicit release gate that combines frontend build, frontend tests, backend tests, backend invariants, affiliate check, baselines, and smoke into one command at repo root.
- No confirmed production affiliate-tag audit from the live outbound path in this pass.

## Gap Analysis

### P0 - Must Close Before Set-and-Leave

1. Fill production ownership and topology

Current gap: `OPS.md` still says the backend host, MongoDB location, log location, and access details require owner action.

Why it matters: if the backend or worker fails, the product cannot be recovered quickly by anyone who does not already know the infrastructure from memory.

Done when:

- `OPS.md` names the backend host/provider.
- MongoDB location and backup owner are documented.
- Log access command/dashboard is documented.
- Restart command is documented.
- Primary and backup operator are named.

2. Prove production canary alerting

Current gap: canary behavior is documented, but this pass did not verify that `PROD_API_URL`, `RESEND_API_KEY`, `ALERT_EMAIL_TO`, and `ALERTS_FROM_EMAIL` are configured and working.

Why it matters: unattended products fail quietly unless the alert path itself is tested.

Done when:

- GitHub scheduled smoke workflow has run against production in the last 24 hours.
- A forced test alert or known failing dry run reaches the operator inbox.
- Runbook states where to see current canary status.

3. Create one release gate

Current gap: checks exist, but they are spread across frontend, backend, scripts, docs, and CI assumptions.

Recommended root command:

```bash
npm run build
npm run test
cd backend && npm test && npm run check:invariants && npm run check:affiliate
```

Production/staging gate should additionally run:

```bash
cd backend && BACKEND_URL="$BACKEND_URL" npm run check:baselines && npm run smoke
```

Done when:

- A single documented command or Make target runs the local release gate.
- CI runs the same gate on PRs.
- Production promotion requires the remote baseline/smoke gate.

4. Verify affiliate attribution in the real click path

Current gap: backend tests validate config behavior, but this pass did not verify a live product click with real production tags.

Why it matters: the app can be useful but fail as a business if outbound clicks are untagged or placeholder-tagged.

Done when:

- Production `/api/affiliate/redirect` emits the expected marketplace tag.
- At least one test click records `affiliate_clicks`.
- No production DB row contains `dev-placeholder-not-a-real-tag`.
- Client untagged fallback behavior is either disabled in production or tracked as revenue leakage.

### P1 - Needed for Low-Touch Reliability

5. Complete verification-tier contract

Current gap: `VerificationTier` exists in `src/types/product.ts`, but the backend/API/UI contract is not fully closed.

Why it matters: the product’s trust promise depends on not confusing confirmed delivered totals with inferred/estimated/checkout-only figures.

Done when:

- Backend normalizes every price row with `verificationTier`.
- Frontend renders confirmed, inferred, estimated, checkout-only, pending, and failed states distinctly.
- “Best deal” copy only applies to confirmed rows.
- Tests cover tier rendering and tier-based ranking.

6. Surface partial marketplace failures

Current gap: backend can know blocked/failed marketplaces; UI primarily exposes fallbacks in empty states.

Why it matters: users should know when a marketplace is missing because it failed, not because it was worse or unavailable.

Done when:

- `SearchResponse` includes typed `blockedMarketplaces`, `failedMarketplaces`, `scrapedMarketplaces`, and `fallbackReason`.
- Compare UI shows partial failure states compactly.
- Failed/blocked marketplaces offer direct Amazon fallback links with affiliate tags where available.

7. Finalize ProductCard regression coverage

Current gap: ProductCard now exists, but broad UI behavior after the refactor needs focused tests and visual review.

Done when:

- Compare results render for catalog, scraped-live, scraped-cached, degraded, and amazon-search modes.
- ProductCard tests cover confirmed row, pending row, checkout-only row, terminal failed row, no-Malta row, and not-sold-here row.
- Mobile screenshot confirms the first useful product evidence appears quickly after search metadata.

8. Add production data freshness guardrails

Current gap: baselines and invariants exist, but set-and-leave needs clear automated decisions when data freshness drifts.

Done when:

- `check:baselines` is run on a schedule against production.
- Alert thresholds are tied to worker liveness, stale confirmed rows, queue backlog, and marketplace breaker state.
- Alerts include the exact runbook section to follow.

### P2 - Needed for Product Polish and Operator Confidence

9. Consolidate stale/legacy docs

Current gap: deployment docs still include older `/api/discover`-centric descriptions, while the product now centers `/api/search`, cache, hydration, and workers.

Why it matters: stale docs create operational risk during incidents.

Done when:

- `DEPLOYMENT_CHECKLIST.md`, `DOCKER_K8S_DEPLOYMENT.md`, and `DOCKER_K8S_SUMMARY.md` either reflect the current product or are marked legacy.
- `OPS.md` becomes the canonical operating document.
- README links point to the current runbook and release gate.

10. Add dashboard-quality operator view

Current gap: telemetry endpoints exist, but the operator still has to query them manually or infer state from logs.

Done when an admin/ops view shows:

- Search cache hit rate.
- Cache age distribution.
- Worker success rate by marketplace.
- Queue backlog and stuck jobs.
- Marketplace breaker state.
- Failed smoke/canary history.
- Affiliate click count and unknown-age click count.

11. Close “empty product surface” states

Current gap: the product has useful fallbacks, but set-and-leave needs every major no-data state to be deliberate and conversion-aware.

Done when:

- Empty featured deals explains whether data is still verifying vs unavailable.
- No results differentiates no catalog match, scrape blocked, stale cache unavailable, and invalid query.
- Product detail page has a clear next action when all marketplaces fail.

12. Make cache coverage marketplace-aware

Current gap: search cache is keyed by query; marketplace masks and coverage metadata are not fully first-class.

Done when:

- Cache entries store marketplace coverage.
- Filtered marketplace searches cannot inherit misleading metadata from another coverage set.
- Pagination `hasMore` reflects actual coverage and scrape budget.

### P3 - Nice-to-Have Before Scaling

13. Use marketplace health ranking in scheduling

Current gap: health ranking exists, but scheduling is mostly static.

Done when:

- Search anchor marketplaces can adapt during degraded periods.
- Hydration order uses marketplace health within equal-priority jobs.
- Dashboard shows when strategy changes.

14. Add fixture-based scraper regression suite

Current gap: parser unit tests exist, but captured full-page fixtures are the best defense against Amazon layout changes.

Done when fixtures cover:

- Search cards per marketplace.
- PDP confirmed paid shipping.
- PDP confirmed free shipping.
- Checkout-only shipping.
- No Malta shipping.
- No featured offer.
- Offer-listing recovery.
- WAF/challenge/empty body.

15. Formalize backup/restore and data retention

Current gap: Mongo collections and TTLs exist, but backup/restore is not proven here.

Done when:

- Backup schedule documented.
- Restore drill performed.
- Critical collections listed with retention policy.
- Recovery time objective is stated.

## “Set-and-Leave” Checklist

### Product Path

- [ ] Home search works on desktop and mobile.
- [ ] Compare results render without error boundary.
- [ ] Product card states are visually distinct and tested.
- [ ] Affiliate click path works with production tags.
- [ ] Empty/failure states always offer a next action.

### Data Truth

- [ ] Every price row has a verification tier.
- [ ] Confirmed totals are never mixed with estimated totals in “best deal” claims.
- [ ] Stale cache is clearly labelled.
- [ ] Marketplace failures are visible to users.
- [ ] Invariants pass against production data.

### Operations

- [ ] Backend host, Mongo host, logs, access, and restart steps are documented.
- [ ] Health/readiness endpoints are wired to hosting probes.
- [ ] Production canary runs on schedule.
- [ ] Alert email path is proven.
- [ ] Baselines run on schedule.
- [ ] Queue backlog and worker liveness are monitored.

### Release

- [ ] One local release gate exists.
- [ ] CI runs build, tests, invariants, and affiliate checks.
- [ ] Remote smoke/baseline gate runs before promotion.
- [ ] Rollback command is documented.
- [ ] Stale deployment docs are removed or marked legacy.

## Suggested Final Roadmap

### Slice 1: Release Confidence

- Add root `make release-check` or `npm run check:release`.
- Fill `OPS.md` production topology.
- Verify canary email.
- Verify production affiliate redirect.

Outcome: the product is diagnosable and deployable without guesswork.

### Slice 2: Trust Contract

- Populate `verificationTier` backend-wide.
- Extend `SearchResponse` metadata.
- Update ProductCard and empty/failure states.
- Add focused tests.

Outcome: users can trust what each price means.

### Slice 3: Unattended Operations

- Schedule baseline checks.
- Build an admin worker/cache health view.
- Add production data freshness alerts.
- Prove backup/restore.

Outcome: the product can run while the operator is not actively watching logs.

### Slice 4: Polish and Scale

- Clean legacy docs.
- Add scraper fixtures.
- Make cache coverage marketplace-aware.
- Feed marketplace health into scheduling.

Outcome: less manual intervention as traffic and scraper volatility increase.

## Bottom Line

The product is past prototype shape: it builds, backend tests pass, and the architecture has serious thought behind truth, scraping, fallback, and operations.

It is not yet set-and-leave. The remaining gap is operational closure and trust-state closure:

- Operators need one release gate, live canary proof, concrete host/log/runbook details, and verified affiliate attribution.
- Users need every price/fallback state to clearly say what is confirmed, what is estimated, what is stale, and what failed.

Close those two loops and the product becomes reasonable to leave running with periodic review instead of constant babysitting.
