# Data Registry

Authoritative source: `src/types/product.ts` (frontend), `backend/src/routes/search.js:normalizeMarketplacePrice` (backend normalization).

---

## Core Product Document (MongoDB: `products` collection)

### asin

| | |
|---|---|
| **Type** | string |
| **Meaning** | Amazon Standard Identification Number. 10 uppercase alphanumeric characters. Unique per product across all marketplaces. |
| **Source** | Amazon search result scrape, user ingest, admin create |
| **Required** | Yes |
| **Can be null** | No |
| **Example** | `"B0D5L3NQJX"` |
| **Validation** | `/^[A-Z0-9]{10}$/` — enforced on ingest and create |
| **Display rule** | Never shown to user directly in main UI. Used to build affiliate URLs and as product identity key. |
| **Trust implication** | ASINs are stable Amazon identifiers; they do not guarantee product existence in a given marketplace. |
| **Failure mode** | An ASIN that exists in one marketplace may return `not_sold_here` in another. |
| **Debugging note** | If products.findOne({asin}) returns null, the product hasn't been seeded. |

---

### canonicalTitle

| | |
|---|---|
| **Type** | string |
| **Meaning** | Normalized product title used for display and relevance scoring. |
| **Source** | Scraped from Amazon search result card (DE preferred for title resolution) |
| **Required** | Yes |
| **Can be null** | No (placeholder `"Amazon product {asin}"` used when unknown) |
| **Example** | `"Apple iPhone 15 Pro Max 256GB"` |
| **Validation** | Must be > 0 chars; `normalizeProductForResponse` returns null if empty |
| **Display rule** | Shown as product name in card and detail views |
| **Trust implication** | May be truncated or Amazon-localized. Not guaranteed to match the user's query tokens. |
| **Failure mode** | Bot-challenge pages return garbled HTML; title may extract as empty string causing the product to be dropped by normalizeProductForResponse. |
| **Debugging note** | If product disappears from results, check if canonicalTitle is empty in MongoDB. |

---

### canonicalImage

| | |
|---|---|
| **Type** | string (URL) |
| **Meaning** | Primary product image URL. |
| **Source** | Scraped from Amazon search result card |
| **Required** | Yes (placeholder `/placeholder.svg` when unknown) |
| **Can be null** | No |
| **Example** | `"https://m.media-amazon.com/images/I/71YLYV39H9L._AC_UL320_.jpg"` |
| **Display rule** | Shown as product image in cards |
| **Failure mode** | Amazon CDN images can expire. Old cached products may have dead image URLs. |

---

### category

| | |
|---|---|
| **Type** | string enum |
| **Meaning** | Product category for UI filtering. |
| **Source** | Inferred from title keywords (via `inferCategory` in products.js) or set explicitly on admin create |
| **Valid values** | `Electronics`, `Gaming`, `Beauty`, `Home` |
| **Required** | Yes |
| **Can be null** | No (defaults to `Electronics`) |
| **Display rule** | Used in filter UI. |
| **Trust implication** | Category is inferred by title regex — may be wrong for edge cases. |
| **Debugging note** | `inferCategory` in `routes/products.js:116` runs on every response and overrides the stored value. |

---

### condition

| | |
|---|---|
| **Type** | string enum |
| **Meaning** | Product condition: new/refurbished/renewed/used/open-box |
| **Source** | Detected from title via `detectCondition` in `routes/search.js:118` |
| **Required** | No (older catalog rows may not have it; treat undefined as 'new') |
| **Can be null** | Yes |
| **Example** | `"refurbished"` |
| **Display rule** | Show warning badge if not 'new'. Never mix refurbished results with new without a clear label. |
| **Trust implication** | Detection is regex-based, so a title like "Renewed Vitamin Supplement" could false-positive. |
| **Failure mode** | Missing field treated as 'new' by frontend display. |

---

### featured

| | |
|---|---|
| **Type** | boolean |
| **Meaning** | Whether the product appears in the featured deals section on the homepage. |
| **Source** | Set by admin |
| **Required** | Yes |
| **Can be null** | No (defaults to false) |
| **Display rule** | Featured products appear first in `?deals=true` query. |

---

### prices[]

Array of per-marketplace price rows. One entry per tracked marketplace (DE, IT, FR, ES).

Product decision pages must preserve all four marketplace identities even when a row is missing or incomplete. Missing, stale, failed, and unavailable states are user-visible data, not display noise.

**UI offer clarity states:**
- `CONFIRMED_TOTAL` — item price, shipping, and delivered total are confirmed.
- `CONFIRMED_DELIVERY` — delivery/shipping is confirmed but no safe delivered total is available.
- `ESTIMATED_TOTAL` — estimate exists but must not be shown as a confirmed total.
- `SHIPPING_NOT_STATED` — no stated shipping evidence was found.
- `DELIVERY_NOT_CONFIRMED` — delivery may exist but has not been confirmed.
- `DELIVERY_UNAVAILABLE` — marketplace does not ship/sell this ASIN to Malta.
- `HYDRATION_FAILED` — worker/parser did not complete a trustworthy row.
- `STALE` — data exists but is beyond freshness budget.
- `UNKNOWN` — only allowed when the row itself is absent or cannot be classified.

Product decision rows must show item price, shipping, delivered total when valid, delivery state, confidence, freshness, failure reason, and source method.

---

### prices[].marketplace

| | |
|---|---|
| **Type** | string enum |
| **Meaning** | Which Amazon marketplace this price row covers. |
| **Valid values** | `DE`, `IT`, `FR`, `ES` |
| **Required** | Yes |
| **Can be null** | No |

---

### prices[].basePrice

| | |
|---|---|
| **Type** | number or null |
| **Meaning** | Amazon's listed item price (not including Malta shipping). In EUR. |
| **Source** | Scraped from Amazon product page (buybox price or "Item Price" line) |
| **Required** | No |
| **Can be null** | Yes — null when product is `hard_unavailable` or `not_sold_here`, or when extraction failed |
| **Example** | `899.99` |
| **Validation** | Must be a finite positive number or null |
| **Display rule** | Show as item price. Never show as total price. If null, show "Price unavailable". |
| **Trust implication** | Scraped from Amazon listing. Price may include VAT (EU) or not, depending on marketplace display. |
| **Failure mode** | DOM change can cause null extraction on a valid product. Canary check catches this within 6h. |
| **Debugging note** | If basePrice is null but product shows as available, check `basePriceSource`. |

---

### prices[].shippingPrice

| | |
|---|---|
| **Type** | number or null |
| **Meaning** | Malta-specific shipping cost in EUR. |
| **Source** | Scraped from Amazon product page, set to Malta delivery address |
| **Required** | No |
| **Can be null** | Yes — null when shipping is not shown, hidden until checkout, or when product doesn't ship to Malta |
| **Example** | `6.99` |
| **Validation** | Must be finite non-negative number or null |
| **Display rule** | Show as shipping cost. If null with confirmed availability, show "Shipping to Malta: see at checkout". Never invent a value. |
| **Trust implication** | Only reliable when `shippingPriceSource` is `confirmed` or `cart-simulated`. |
| **Failure mode** | Amazon frequently hides Malta shipping behind the cart step ("checkout-only" pattern). This is the primary cause of null shipping on otherwise available products. |
| **Debugging note** | Look at `rawAvailabilityText` for the raw Amazon availability message. |

---

### prices[].totalPrice

| | |
|---|---|
| **Type** | number or null |
| **Meaning** | basePrice + shippingPrice. The real cost to a Malta buyer. |
| **Source** | Computed by backend normalization (`normalizeMarketplacePrice` in search.js) |
| **Required** | No |
| **Can be null** | Yes — null unless BOTH basePrice and shippingPrice are confirmed values |
| **Example** | `906.98` |
| **Validation** | **TRUTH_REGISTRY I9:** totalPrice MUST be null if shippingPriceSource is not `confirmed` or `cart-simulated`. Never compute totalPrice from estimated shipping. |
| **Display rule** | Show as "Total to Malta". If null, never show a combined total. Show component prices only. |
| **Trust implication** | This is the most critical field for user trust. A wrong totalPrice misleads the buyer. |
| **Failure mode** | If totalPrice is set when shippingPriceSource is `estimated`, users will see a fake cheapest price. I9 enforcement in normalizeMarketplacePrice prevents this. |
| **Debugging note** | If totalPrice unexpectedly null: check shippingPriceSource. If unexpectedly non-null with estimated shipping: I9 enforcement is missing from that code path. |

---

### prices[].currency

| | |
|---|---|
| **Type** | string |
| **Meaning** | Currency symbol |
| **Source** | Parsed from Amazon price text |
| **Required** | Yes |
| **Can be null** | No (defaults to `€`) |
| **Example** | `"€"` |
| **Display rule** | Always show before the price. |

---

### prices[].availabilityStatus

| | |
|---|---|
| **Type** | string enum |
| **Meaning** | Whether the product can be purchased and shipped to Malta from this marketplace. |
| **Valid values** | `available`, `restricted`, `no_malta_shipping`, `hard_unavailable`, `not_sold_here` |
| **Required** | Yes |
| **Can be null** | No |
| **Validation** | Conservative: never upgrade from ambiguous. `hard_unavailable` ⇒ all prices must be null. |
| **Display rules** | |
| | `available` → show price, allow buy link |
| | `restricted` → show price, warn limited availability |
| | `no_malta_shipping` → show base price only, no total, no buy link in comparison |
| | `hard_unavailable` → show "Currently unavailable" |
| | `not_sold_here` → show "Not sold on this marketplace" |
| **Trust implication** | Only `available` and `restricted` rows may be ranked as best price or generate affiliate links. |
| **Failure mode** | If Amazon page is a bot challenge (200 OK, CAPTCHA HTML), `availabilityStatus` may be set incorrectly. Canary check catches this. |

---

### prices[].deliveryEstimate

| | |
|---|---|
| **Type** | string or null |
| **Meaning** | Human-readable delivery time estimate to Malta. |
| **Source** | Scraped from Amazon delivery estimate text |
| **Required** | No |
| **Can be null** | Yes |
| **Example** | `"5-7 business days"` |
| **Display rule** | Show below price if available. Never invent if null. |

---

### prices[].affiliateUrl

| | |
|---|---|
| **Type** | string (URL) or null |
| **Meaning** | Tagged Amazon product link that earns affiliate commission on click-through. |
| **Source** | Constructed server-side using ASIN + marketplace domain + affiliate tag from `config/affiliate.js` |
| **Required** | No |
| **Can be null** | Yes — null only if affiliate tag is missing (shouldn't happen in production) |
| **Example** | `"https://www.amazon.de/dp/B0D5L3NQJX?tag=mt010203-21"` |
| **Display rule** | Only generated for `available` and `restricted` rows. |
| **Trust implication** | Links must use the correct marketplace domain. Cross-domain links (e.g., amazon.de link on an IT price row) would attribute commissions wrong. |

---

### prices[].lastChecked

| | |
|---|---|
| **Type** | Date |
| **Meaning** | When this price row was last fetched from Amazon. |
| **Source** | Set by productHydrator on each successful hydration |
| **Required** | Yes |
| **Can be null** | No |
| **Display rule** | Used to compute `freshnessScore` and `ageMinutes`. Show "Last checked N min ago". |

---

### prices[].needsHydration

| | |
|---|---|
| **Type** | boolean |
| **Meaning** | True when the price row was created from a search scrape and has not yet been verified with Malta-context data. |
| **Source** | Set true on shell creation; set false after productHydrator completes successfully |
| **Required** | No |
| **Can be null** | No (defaults to false) |
| **Display rule** | When true: show "Verifying Malta price..." in the UI. Do not show this row's price as confirmed. |
| **Trust implication** | needsHydration=true means basePrice came from a search result card (marketplace price only), not a product page with Malta shipping context. |

---

### prices[].basePriceSource

| | |
|---|---|
| **Type** | DataConfidence string |
| **Meaning** | Where the basePrice value came from. |
| **Valid values** | `confirmed`, `inferred`, `estimated`, `missing`, `stale`, `checkout-only`, `cart-simulated`, `marketplace-inferred`, `weight-tariff-estimated`, `crowdsourced-click` |
| **Required** | No |
| **Display rule** | If `missing`: show "Price unavailable". If `stale`: show freshness warning. |

---

### prices[].shippingPriceSource

| | |
|---|---|
| **Type** | DataConfidence string |
| **Meaning** | Where the shippingPrice value came from. Most critical field for I9 enforcement. |
| **Valid values** | Same as basePriceSource plus `checkout-only` |
| **Required** | No |
| **Trust implication** | Only `confirmed` or `cart-simulated` allow totalPrice to be computed. |
| **Failure mode** | If `checkout-only`: Amazon shows delivery date but not postage amount on the product page (common for Malta cross-border). shippingPrice must remain null. |

---

### prices[].verificationTier

| | |
|---|---|
| **Type** | string enum |
| **Meaning** | The highest trust level achieved for this row's shipping/total data. |
| **Valid values** | `confirmed`, `inferred`, `estimated`, `checkout-only`, `failed`, `pending`, `pa-api-only` |
| **Required** | No |
| **Display rule** | Used by UI to show verification badges (VerificationMeter component). |
| **Trust implication** | `confirmed` is the only tier that unlocks totalPrice display. |

---

### prices[].freshnessScore

| | |
|---|---|
| **Type** | string enum |
| **Meaning** | How old the price row is, expressed as a freshness band. Computed server-side at response time from `lastChecked`. |
| **Valid values** | `fresh` (<30min), `ok` (<90min), `stale` (<180min), `expired` (≥180min) |
| **Required** | No (computed at response time by normalizeMarketplacePrice) |
| **Display rule** | `fresh`/`ok`: no indicator. `stale`: amber badge "Price may be outdated". `expired`: red badge "Price outdated". Never show stale price as current. |
| **Trust implication** | A `stale` or `expired` row must never be presented as the confirmed current best price. |

---

### prices[].ageMinutes

| | |
|---|---|
| **Type** | number |
| **Meaning** | Age of the row in minutes at the moment the API responded. |
| **Source** | Computed from `lastChecked` at response time |
| **Display rule** | "Last checked N min ago" |

---

### prices[].isPartialQuote

| | |
|---|---|
| **Type** | boolean |
| **Meaning** | True when the totalPrice includes estimated (non-confirmed) values. |
| **Required** | No |
| **Display rule** | If true: show "Estimated total — shipping not confirmed". |

---

### prices[].confidenceScore

| | |
|---|---|
| **Type** | number (0–100) |
| **Meaning** | Server-computed confidence in the row at response time. Decays with age, missing shipping verification, session quality, and consistency warnings. Hard verification failures (needsReverification, implausible delivery/basePrice) clamp to 0. |
| **Source** | `normalizeMarketplacePrice` in `backend/src/routes/search.js`. Never stored. |
| **Required** | No (absent on legacy/cached responses — UI treats absence as "no band") |
| **Display rule** | Display-only. Band derived from score gates the UI (see `confidenceBand`). |
| **Trust implication** | INV-PRICE-003: must NOT influence ranking. |

---

### prices[].confidenceBand

| | |
|---|---|
| **Type** | string enum |
| **Meaning** | Bucketed view of `confidenceScore` used to switch UI display modes. |
| **Valid values** | `high` (≥80), `medium` (≥50), `low` (<50) |
| **Source** | `normalizeMarketplacePrice`. Never stored. |
| **Required** | No |
| **Display rule** | `low`: suppress price number, render "Verify on Amazon" affiliate CTA. `medium`: replace "Confirmed" badge with amber "Estimated" badge, keep price. `high` (or absent): existing confirmed display. Precedence: `needsReverification > low > medium > high`. |
| **Trust implication** | INV-PRICE-003: display-only. Tier 0 with band `low` still ranks above Tier 1 with band `high`. |

---

## Trust State Mapping

The `verificationTier` and `shippingPriceSource` fields together determine the trust state shown to the user:

| shippingPriceSource | verificationTier | Trust State | Total Price Allowed | User Label |
|---|---|---|---|---|
| `confirmed` | `confirmed` | VERIFIED_RECENT (if fresh) | Yes | "Verified price" |
| `cart-simulated` | `confirmed` | VERIFIED_RECENT (if fresh) | Yes | "Verified price" |
| `confirmed` | `confirmed` | VERIFIED_STALE (if stale) | Yes (with warning) | "Price may be outdated" |
| `inferred` | `inferred` | SCRAPED_RECENT | No total | "Malta shipping to confirm" |
| `estimated` | `estimated` | ESTIMATED | No total | "Estimated — see retailer" |
| `missing` | `pending` | UNKNOWN | No | "Checking availability…" |
| `checkout-only` | `checkout-only` | CHECKOUT_ONLY | No | "Shipping shown at checkout" |
| — | `failed` | UNAVAILABLE | No | "Check failed" |

---

## Search Cache Document (MongoDB: `search_cache`)

| Field | Type | Meaning |
|---|---|---|
| `query` | string | Lowercased search query (unique key) |
| `products` | array | Cached product shells from last scrape |
| `cachedAt` | Date | When the cache was written |
| `version` | number | Schema version (current: 4). Mismatch = cache miss |
| `scrapedPages` | number | How many Amazon result pages have been scraped for this query |
| `scrapedMarketplaces` | string[] | Which marketplaces were scraped |
| `blockedMarketplaces` | string[] | Marketplaces that returned CAPTCHA/403 |
| `failedMarketplaces` | string[] | Marketplaces that failed with errors |

TTL: 1 hour (`SEARCH_CACHE_TTL_MS = 60 * 60 * 1000`)

---

## Refresh Job Document (MongoDB: `refresh_jobs`)

| Field | Type | Meaning |
|---|---|---|
| `type` | string | `hydrate`, `offer`, `quote` (offer/quote treated as hydrate) |
| `asin` | string | Target ASIN |
| `marketplace` | string | Target marketplace (DE/IT/FR/ES) |
| `priority` | number | CRITICAL=200, HIGH=100, NORMAL=50, LOW=10 |
| `mode` | string | `auto` (default) or `offers` |
| `force` | boolean | Skip freshness check if true |
| `status` | string | `pending`, `in_progress`, `completed`, `failed` |
| `retries` | number | Retry count (max 5) |
| `scheduledFor` | Date | When to execute the job |
| `createdAt` | Date | When enqueued |
| `lockedAt` | Date | When claimed by worker |
| `reason` | string | Audit string ("user_rehydrate", "search_result", etc.) |
