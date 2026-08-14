# PrezzReali Voice and Copy Rules

Date: 2026-05-08
Status: PROPOSED. Companion to `docs/BRAND_KIT.md` and `docs/DESIGN_TOKENS.md`.

This document is the canonical reference for written language across the PrezzReali UI: headlines, microcopy, button labels, badges, error states, empty states, freshness wording, and shipping uncertainty wording. Every string in the product must conform.

---

## 1. Tone

PrezzReali speaks like a calm Maltese bookkeeper checking a receipt before you pay. The voice is:

- **Dry.** No exclamation points except for hard errors.
- **Specific.** Always name what was checked, on which marketplace, and how long ago.
- **Honest about limits.** If we did not verify it, we say so.
- **Lightly local.** A Maltese reader recognises the product is for them, but the language is plain English (or plain MT/IT/ES/FR/DE per locale).
- **Quietly clever.** A small turn of phrase is allowed in marketing copy. Never in product surfaces.

### Forbidden tone

- Hype ("amazing", "incredible", "unbeatable").
- Marketing-AI ("unlock", "smart", "magic", "instantly", "in seconds", "AI-powered", "revolutionary").
- Coupon-spam ("never overpay again", "savings unlocked", "today only", "clearance prices").
- Casino ("jackpot", "lucky deal", "winner", "spin").
- Excessive personification ("our prices love Malta").
- Anthropomorphic AI ("PrezzReali thinks…", "we believe…", "we promise…").

---

## 2. Claim rules

These claims are **forbidden** unless and until the corresponding data condition is true.

| Claim | Allowed when |
|---|---|
| "Cheapest" | A `totalPrice` exists, `shippingPriceSource ∈ {confirmed, cart-simulated}`, and the row's `totalPrice` is the minimum among all currently displayed rows whose totals are similarly confirmed. |
| "Free shipping" | `shippingPrice === 0` AND `shippingPriceSource === 'confirmed'`. |
| "Delivered to Malta" | `shippingPriceSource ∈ {confirmed, cart-simulated}` AND product is not `hard_unavailable`. |
| "Best deal" | Disallowed everywhere. Use "Best confirmed total" with the same criterion as "Cheapest". |
| "Save €X" | Both compared totals are confirmed; otherwise omit the savings number entirely. |
| "Verified" | `shippingPriceSource ∈ {confirmed, cart-simulated}` AND `freshnessScore ∈ {fresh, ok}`. |
| "Up to date" | `freshnessScore === 'fresh'`. |
| "Available" | `availabilityStatus !== 'hard_unavailable' && availabilityStatus !== 'no_malta_shipping'`. |
| "In stock" | Only when the marketplace's stock signal is positive AND less than 30 minutes old. Never use a default "In stock" when stock is unknown. |

### Forbidden absolute claims

These cannot be made truthfully and are banned site-wide:

- "Guaranteed cheapest"
- "Best price on the market"
- "Lowest in Malta"
- "Cheapest in seconds"
- "The real price of Amazon in Malta" (overclaims when shipping is unverified)
- "We check every offer" (we don't — we check what we cover)
- "100% accurate"

---

## 3. CTA rules

Buttons are verbs the user is asking the system to perform. They are never claims about outcome.

### Allowed primary CTAs

- "Compare" (search submit)
- "See breakdown"
- "Open on Amazon" (affiliate exit, only on confirmed-purchasable rows)
- "Verify Malta shipping" (when verification is the explicit user action)
- "Check this listing"
- "Re-check now" (for stale rows)
- "Paste an Amazon link"

### Forbidden CTA labels

- "Find Cheapest Price" (claim, not action)
- "Get the best deal"
- "Save now"
- "Unlock prices"
- "Buy" (we are not a marketplace)

### Button-label rules

- Verb first.
- No exclamation points.
- 24 character cap on primary button labels (mobile readability).
- Loading state replaces the label with "Working…" — never "Loading…" or "…".

### A/B test note

The current `SearchBar.tsx` runs an experiment between "Search" and "Find Cheapest Price" via `getExperimentAssignment('search_cta_copy')`. Under this rule "Find Cheapest Price" is forbidden. The experiment must be retired or replaced with one between two compliant verbs (e.g., "Compare" vs "Search").

---

## 4. Trust and freshness wording

Each price-trust state has exactly one user-visible label. Do not invent synonyms.

| Backend state (`shippingPriceSource`) | User-visible label | Color token |
|---|---|---|
| `confirmed` | "Delivered to Malta" | `--trust` |
| `cart-simulated` | "Delivered to Malta (simulated cart)" | `--trust` |
| `inferred` | "Estimated — not confirmed" | `--warning` |
| `estimated` | "Estimated — not confirmed" | `--warning` |
| `checkout-only` | "Shipping shown at checkout" | `--info` |
| `missing` | "Stated shipping not found" | `--warning` |
| `stale` | "May be outdated — last checked {time}" | `--warning` |
| `marketplace-inferred` | "Based on marketplace policy — not confirmed" | `--warning` |
| `weight-tariff-estimated` | "Estimated by weight — not confirmed" | `--warning` |
| `crowdsourced-click` | "Reported by users — not confirmed" | `--info` |

### Freshness labels (`freshnessScore`)

| Score | Label | Token |
|---|---|---|
| fresh | "Just updated" | `--trust` |
| ok | "Updated recently" | `--text-muted` |
| stale | "May be outdated" | `--warning` |
| expired | "Outdated — click to recheck" | `--warning` |

`{time}` is rendered as relative time: "5 minutes ago", "2 hours ago", "yesterday", "3 days ago". Never "20251108T140000Z" or "Mon Nov 8".

---

## 5. Shipping uncertainty language

Shipping is the load-bearing trust column. Wording is strict.

| Condition | Required wording |
|---|---|
| Stated shipping found and parsed | "Shipping €X — confirmed at checkout" |
| Free shipping confirmed | "Free shipping — confirmed at checkout" |
| Delivery confirmed but cost only at checkout | "Shipping shown at checkout" |
| Locale parser failed (no shipping line found in DOM) | "Stated shipping not found on this listing" |
| Locale parser regex miss (parsing bug, e.g. IT/ES) | (debug only — `shippingFailureReason: 'LOCALE_PATTERN_MISS'`) — user copy: "Stated shipping not found on this listing" |
| Marketplace blocks Malta delivery | "Does not ship to Malta" |
| Cross-border block (e.g., Amazon.de Spedizione) | "Cross-border delivery to Malta — see checkout" |

### Forbidden shipping copy

- "Free shipping" (without confirmation).
- "Delivers worldwide".
- "Available everywhere".
- "Shipping included" (use "Free shipping" only when confirmed).
- "We don't know" / "Unknown" / "—".

---

## 6. Stale price language

A stale price MUST carry both a label and a recovery action.

| Pattern | Example |
|---|---|
| Inline label | "May be outdated — last checked 4 hours ago" |
| Click gate | "This price is older than 24 hours. **Re-check now** before clicking through." |
| Hover/long-press detail | "Last verified at 12:42 PM CET on Amazon DE." |

### Forbidden stale copy

- "Recent price" (when it is not).
- "Latest" (without timestamp).
- "Live" (when not actively re-verified).

---

## 7. No-result and zero-result language

Per the project's Zero-Result Truth Rule, a zero-result UI must distinguish *why* there were zero results.

| Cause | User-visible copy |
|---|---|
| Catalog covered, no matches | "No matches in our covered catalog. Try a broader term, or paste an Amazon link." |
| Category not covered | "We don't yet cover {category} in Malta. Paste an Amazon link to compare it directly." |
| Catalog only partial | "Coverage for {category} is partial. Results may be incomplete — try a broader term." |
| All candidates filtered out by Malta filter | "All matches were excluded because they don't ship to Malta." |
| Search normalization failed | "We couldn't parse that query. Try a product name or paste an Amazon link." |
| Source/API failure | "We couldn't reach Amazon right now. Try again in a moment." |
| Seed/mock data only | "This category has no live data yet — only sample listings. We'll add it." |

### Forbidden zero-result copy

- "0 matches"
- "Nothing found"
- "No products"
- "Sorry, nothing here!"
- Any copy that implies the product does not exist in Malta when in fact our coverage is partial.

---

## 8. Verification and progress language

Verification copy must always reference a specific count and a specific marketplace pool.

| State | Allowed copy |
|---|---|
| Verifying | "Verified {n} of {m} marketplaces" |
| Partially verified, polling stopped | "Stopped at {n} of {m} — partial result" |
| Timed out | "Verification timed out at {n} of {m}. Showing partial results." |
| Stalled | "Verification stalled. Reload to retry." |
| Complete | "Verified {m} of {m}" or just hide the bar. |

### Forbidden verification copy

- "Loading…"
- "Some markets still verifying"
- "Hold tight"
- "Almost there"
- "Searching for the best deal" (claim AND vague)

---

## 9. Empty-state language

All empty states must:
- Name what is empty.
- Name a probable cause.
- Offer one recovery action.

Examples:

- "No saved comparisons yet. Search a product to start a comparison."
- "Filters excluded all results. **Clear filters** to see {n} listings."
- "No live prices in this category yet. **Paste an Amazon link** to compare it manually."

---

## 10. Error-state language

Errors should:
- State what failed in user terms (not "500 Internal Server Error").
- State whether it is transient or persistent.
- Offer one recovery.

Examples:

- "Couldn't reach Amazon DE just now. Other marketplaces still loaded — try this one again in a moment."
- "Search service is briefly unavailable. Retry in a few seconds."
- "We had to stop verification early. Showing the rows we did finish."

### Forbidden error copy

- "Oops!"
- "Something went wrong"
- "Error 500"
- Stack-trace text in user UI.
- "Contact support" without a link or address.

---

## 11. Freshness disclosure on the receipt-stamp pattern

The verified delivered total uses a stamp affordance. The stamp text is fixed:

```
DELIVERED MALTA · CONFIRMED
{retailer} · last checked {time}
```

`{retailer}` resolves to "Amazon.de", "Amazon.it", etc. `{time}` is relative.

Never put a stamp on a row that is not `confirmed` or `cart-simulated`. Never substitute "ESTIMATED" or "PARTIAL" inside a stamp; use the bordered chip pattern for those.

---

## 12. Locale considerations

The product is multilingual (EN, IT, MT, ES, FR, DE). Rules are tone-equivalent across locales. In all locales:

- Avoid English idioms in non-EN copy.
- Currency is always EUR.
- Dates respect the user's locale (`LOCALE_BCP47` map already in `src/components/ProductCard.tsx`).
- Maltese (`mt`) uses sentence case. Never SHOUTING CAPS.

---

## 13. Quick checklist before shipping a string

- [ ] Is the claim allowed by §2?
- [ ] Is the wording from the canonical list in §4 / §5 / §6?
- [ ] Is the tone dry and specific (§1)?
- [ ] If a CTA, is it a verb (§3)?
- [ ] If a freshness label, does it match `freshnessScore` (§4)?
- [ ] Does the empty/error state name cause and recovery (§7, §9, §10)?
- [ ] No forbidden marketing-AI words?
- [ ] Localised in EN/IT/MT/ES/FR/DE?
