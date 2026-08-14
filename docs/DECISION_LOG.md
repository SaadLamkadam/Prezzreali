# Decision Log

Architectural, product, and engineering decisions with reasoning. Most recent first.

---

## D1: Railway + MongoDB Atlas over Supabase

**Date:** Early 2025  
**Status:** IMPLEMENTED

**Decision:** Migrate backend from Supabase Edge Functions + Postgres to Railway (Node.js/Express) + MongoDB Atlas.

**Reasoning:**
- Supabase Edge Functions are limited to Deno runtime and have cold starts that made hydration latency unacceptable.
- PostgreSQL schema rigidity made iterating on the `prices[]` array structure slow.
- MongoDB's document model fits the "one product, many marketplace price snapshots" data shape exactly.
- Railway gives persistent Node.js with background workers (Supabase has no persistent process model).

**Consequences:**
- The `supabase/functions/` directory still exists but is ORPHANED. See G3 in KNOWN_GAPS.md.
- MongoDB `products` collection is now canonical. Supabase tables are legacy.

---

## D2: Malta egress proxy as a hard requirement

**Date:** Early 2025  
**Status:** IMPLEMENTED

**Decision:** All production Amazon hydration requests MUST route through a Malta-geolocated proxy. This is enforced by `backend/src/config/maltaEgress.js` which throws on startup if the proxy is not configured.

**Reasoning:**
- Amazon returns different prices, availability, and shipping options based on the requester's geolocations.
- Without a Malta IP, hydration returns German or UK prices — not the price a Malta buyer sees.
- This is the core product promise: "actual Malta price" not "EU price."

**Consequences:**
- Local dev without a Malta proxy requires `ALLOW_NON_MALTA_EGRESS=true`.
- Prices captured without Malta context are discarded or marked `estimated`.
- This is a recurring source of false-negative hydration (proxy flagged, returns non-Malta page).

---

## D3: Hydration via queue (refresh_jobs) instead of in-request

**Date:** Early 2025  
**Status:** IMPLEMENTED

**Decision:** Price hydration (fetching the full Amazon product page to get Malta shipping) is done asynchronously via a MongoDB-backed job queue, not inline in the search request.

**Reasoning:**
- A single Amazon hydration takes 2–8s. Blocking a search request on it would make search unusable.
- Multiple users searching similar terms would trigger duplicate hydrations — the queue deduplicates via idempotency (one job per ASIN+marketplace).
- The SSE stream (`/api/search/stream/:cacheKey`) lets the frontend poll for completion without blocking.

**Consequences:**
- Search responses return `needsHydration: true` for pending rows.
- The Compare page shows "Verifying..." while waiting for hydration.
- Hydration can fail silently if the worker crashes — the job stays `in_progress` until `reclaimStuck()` on server restart.

---

## D4: Search cache versioning (SEARCH_CACHE_VERSION)

**Date:** Mid 2025  
**Status:** IMPLEMENTED. Current version: 4

**Decision:** All search cache documents embed the version number. A version mismatch causes cache miss (falls through to live scrape).

**Reasoning:**
- When a new marketplace is added or ranking logic changes, cached results from before the change are stale in a semantic sense (they don't include the new marketplace's data).
- Without versioning, users would see partial results from the cache for up to 1 hour.
- Incrementing the version is a one-line change that forces all caches to expire cleanly.

**Consequences:**
- Every cache bump causes a full rescrape spike on the first search after deploy.
- Never increment the version in a hotfix without confirming the rescrape spike is acceptable.

---

## D5: totalPrice only for confirmed/cart-simulated shipping (TRUTH_REGISTRY I9)

**Date:** Mid 2025  
**Status:** IMPLEMENTED AND TESTED

**Decision:** `totalPrice` (basePrice + shippingPrice) is computed and returned ONLY when `shippingPriceSource === 'confirmed' || 'cart-simulated'`. For `estimated`, `inferred`, or `missing` sources, `totalPrice` is null.

**Reasoning:**
- Malta shipping costs are highly variable and often hidden until checkout.
- Displaying an estimated total as a confirmed total is a false representation that can mislead users by €10–€40 per order.
- Users who trust our "cheapest" ranking based on an estimated total and then pay more at checkout are betrayed users.

**Consequences:**
- Products with `null totalPrice` go to tier 1 (pending) in ranking — they never beat tier 0 (confirmed) products.
- This creates the "two-tier compare view" where confirmed rows are visually separated from pending rows.
- See INVARIANTS.md I4 and tests in `backend/src/engines/product-resolver.invariants.test.js`.

---

## D6: Affiliate tag `mt010203-21` for all EU marketplaces

**Date:** Early 2025  
**Status:** IMPLEMENTED

**Decision:** A single Amazon Associates tag (`mt010203-21`) is used for all four marketplaces (DE, IT, FR, ES). Tags are injected at response time via env vars `AMAZON_AFFILIATE_TAG_{DE,IT,FR,ES}`.

**Reasoning:**
- Amazon Associates is marketplace-specific (amazon.de tag != amazon.it tag) but the program can be structured with one "international" account.
- All four env vars are required in production — missing any one causes the affiliate config validator to throw on startup.

**Consequences:**
- Affiliate URL construction is in `backend/src/routes/search.js:337`.
- Affiliate links are ONLY generated for purchasable rows (see INVARIANTS.md I7).
- Tag validation is tested in `backend/src/config/affiliate.test.js`.

---

## D7: DE + IT as default scrape marketplaces (not all four)

**Date:** Mid 2025  
**Status:** IMPLEMENTED

**Decision:** Live Amazon scrapes default to DE and IT marketplaces. FR and ES are scraped on a staggered hourly cron, not on every user search.

**Reasoning:**
- Scraping all four marketplaces per user search would quadruple CAPTCHA risk and scrape budget.
- DE and IT cover the majority of Malta buyer preferences for price-comparison purposes.
- FR and ES are included via catalog crawl (background cron) rather than foreground per-search scrape.

**Consequences:**
- FR and ES results in search may be stale (up to 1hr old from cron).
- Users explicitly filtering to FR or ES may see fewer live results.

---

## D8: Circuit breaker is in-memory, not persisted

**Date:** Mid 2025  
**Status:** IMPLEMENTED

**Decision:** The per-marketplace circuit breaker state (open/closed/half-open, failure count) lives in process memory in `amazonSession.js`. It is NOT persisted to MongoDB.

**Reasoning:**
- Persisting circuit breaker state adds DB writes on every scrape attempt.
- The breaker resets naturally when the underlying scrape block clears — a server restart achieves the same effect.
- In a single-instance Railway deployment, in-memory state is reliable.

**Consequences:**
- If you need to reset the circuit breaker: restart the server.
- In a multi-instance deployment (future), breakers would diverge per instance. This is a scaling risk.
- There is no admin endpoint to force-reset the breaker. A restart is the only mechanism.

---

## D9: No Maltese retailer integration

**Date:** 2025  
**Status:** DECIDED (out of scope permanently)

**Decision:** PrezzReali does NOT integrate with Maltese brick-and-mortar or e-commerce retailers (MediaMarkt Malta, Gadgets Malta, etc.).

**Reasoning:**
- The Maltese retail market is too small to negotiate data partnerships.
- Scraping Maltese retailer sites without permission creates legal risk.
- Including local retailer prices that are consistently higher than Amazon EU would confuse the value proposition.
- The moat is "cheapest Amazon EU for Malta buyers" — not "generic price comparison."

**Consequences:**
- Users looking for local pickup options will not find them on PrezzReali.
- The positioning is explicitly Amazon EU only.

---

## D10: No browser extension

**Date:** 2025  
**Status:** DECIDED (out of scope permanently)

**Decision:** PrezzReali will not ship a browser extension.

**Reasoning:**
- Browser extension review cycles (Chrome, Firefox, Safari) are slow and can gate features behind store approval.
- Extension maintenance is a separate surface with separate security surface area.
- The SEO + price alert moat does not require always-on browser presence.
- Trust is built through the core web experience, not through following users around Amazon.

**Consequences:**
- Users must come to PrezzReali (via search or alert email) rather than seeing PrezzReali data inline on Amazon.

---

## D11: Honeypot ASINs as canary tripwires

**Date:** 2025  
**Status:** IMPLEMENTED

**Decision:** Certain products are marked `_honeypot: true` in MongoDB. They are excluded from all public listings but are accessible via direct ASIN lookup. The canary check monitors them.

**Reasoning:**
- Honeypots detect scraper behavior (mass ASIN enumeration hits the honeypots).
- They also serve as canary checks: if honeypot hydration fails, Amazon DOM may have changed.

**Consequences:**
- Public listing routes all include `filter._honeypot = { $ne: true }`.
- This is enforced by an invariant test (INVARIANTS.md I6, `products.test.js`).

---

## D12: SSE stream for hydration progress (not polling)

**Date:** Mid 2025  
**Status:** IMPLEMENTED

**Decision:** The frontend receives hydration progress via Server-Sent Events (SSE) at `/api/search/stream/:cacheKey`, not via polling.

**Reasoning:**
- Polling at short intervals (1–2s) wastes Railway bandwidth and creates unnecessary load.
- SSE pushes exactly when a hydration job completes — no unnecessary round trips.
- SSE is simpler than WebSockets for this one-way (server → client) flow.

**Consequences:**
- `useHydrationStream.ts` manages the SSE connection lifecycle.
- SSE connections time out after 90s by default. The frontend falls back to showing stale data.
- `useHydrationTimeout.ts` marks rows `stale` after the timeout budget expires.

---

## D13: Vercel for frontend, not Railway

**Date:** Early 2025  
**Status:** IMPLEMENTED

**Decision:** Frontend is deployed on Vercel. Backend is on Railway. They communicate via the Vite proxy in dev (`/api` → `localhost:5001`) and via CORS in production.

**Reasoning:**
- Vercel's CDN and Vite build pipeline are better suited for the React SPA than Railway.
- Railway's persistent process model is essential for background workers and cron — unnecessary for static/SSR frontend.
- Separation lets each be scaled, deployed, and monitored independently.

**Consequences:**
- Frontend deploy on Vercel does NOT restart the backend workers.
- Backend env vars (Railway) and frontend env vars (Vercel) are managed separately.
- CORS must be explicitly configured in `backend/src/server.js` to allow Vercel's domain.

---

## D14: No hosted CI — quality gate via pre-commit + Vercel

**Date:** 2026-05-12
**Status:** IMPLEMENTED

**Decision:** Do not run a hosted CI provider for this repository. The quality gate is enforced by a local pre-commit hook plus Vercel's build/preview checks on push.

**Reasoning:**
- G18 made GitHub Actions unusable on this repo (ghost workflow keeps firing `startup_failure`). GitHub Support ticket was prepared but is not a confirmed unblock path.
- The CircleCI replacement (`docs/CI_RECOVERY.md`) was implemented (`.circleci/config.yml` written, validated, fix committed in `5271c8a`) but the project could not be onboarded — `saadsirius/malta-price-compare` did not appear in the CircleCI project list. The most likely cause is the CircleCI GitHub App not having access to this specific repo, which requires a GitHub UI permission change that cannot be driven from CLI.
- The local pre-commit hook already runs the exact same gate that CircleCI was going to run: `tsc --noEmit`, `pnpm test` (333 frontend tests), and backend `npm test` (567 tests). It was observed firing twice in this session (commits `5271c8a` and `42f6432`), both passing.
- Vercel runs a full build on every push and surfaces it as a GitHub commit status, covering the deploy-side check.
- The repo is solo; there are no PR contributors who could push without the hook. Once contributors are added, this decision should be revisited.

**Consequences:**
- Pre-commit hook is now a release-critical surface. If it is bypassed (`git commit --no-verify`) or silently disabled, the quality gate disappears entirely. Do not bypass it without an explicit recorded reason.
- A new contributor joining the repo will not have the pre-commit gate until they configure it; onboarding docs must call this out.
- `.circleci/config.yml` is retained on disk but inactive, so reactivation does not require rewriting it.
- The GitHub Support ticket for G18 is deferred. Actions is not in the release path, so there is no urgency.
- Branch protection on `main`/`develop` can no longer require a CI check (none exists). The only protection is the pre-commit gate plus reviewer discipline. Vercel's build status can still be set as a required check.


## D15: Recover hydration queue via operator endpoint + cron sweep widening

**Date:** 2026-05-13
**Status:** IMPLEMENTED

**Decision:** Resolve queue starvation by (a) adding a secret-gated `POST /api/scraper/enqueue-pending` endpoint that scans the canonical `products` collection for any price row needing hydration, and (b) widening two crons so the queue never goes empty as the catalog grows.

**Reasoning:**
- 3,376 ASINs tracked, 0 offers hydrated after 24h. The refresh worker was healthy but the queue was empty.
- The hot-lane (every 30 min) only queried `marketplace_offers`, which is currently unpopulated. The canonical price data lives in `products.prices`.
- The catalog-sweep (daily 02:30) gated on `updatedAt < 7 days ago`, which permanently excluded freshly-discovered rows. Catalog discovery ran nightly but its output never reached the queue.
- A worker restart between 03:30 (discovery) and 02:30 next day (sweep) would lose the in-flight queue with no recovery path.

**Consequences:**
- Operators can now drain pending hydrations at will via the new endpoint, capped at 500 products per call for blast-radius safety. Idempotent — `refreshQueue.enqueue` upserts on (asin, marketplace, mode, status).
- Hot-lane cron now sweeps both `marketplace_offers` AND `products`, doubling its DB load every 30 min. Acceptable: `enqueueStaleProducts` already runs hourly per-marketplace; running it once globally every 30 min adds bounded read load.
- Catalog-sweep now enqueues up to 2000 `needsHydration:true` rows nightly instead of 500. Per-marketplace concurrency cap (3) still applies; the queue absorbs the larger burst over a few hours.
- Risk: a captcha storm if 2000 rows enqueue at once on a single marketplace. Mitigated by per-key cap in `runWithPerKeyCap` and reason-specific retry delays already in `refreshQueue.retry`.

