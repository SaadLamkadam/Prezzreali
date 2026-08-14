# Local Dev Seeding

Deterministic, isolated catalog data for the local Docker stack. Lets the
frontend render product cards and product pages without hitting production
Atlas, without scraping Amazon, and without enabling workers.

Governed by **INV-SEED-001..010** in [INVARIANTS.md](INVARIANTS.md).

---

## Files

| File | Purpose |
| --- | --- |
| `backend/src/scripts/seed-local-dev-data.js` | Pure data + safety guards (no Mongo, no network) |
| `backend/src/scripts/seed-local-dev-catalog.js` | Writes 6 dev products via upsert |
| `backend/src/scripts/clear-local-dev-catalog.js` | Removes only seed-marked documents |
| `backend/src/scripts/seed-local-dev.test.js` | Pure unit tests for the safety guards |

## Commands

Run from inside the running backend container so it uses the in-network
Mongo URI (`mongodb://admin:...@mongo:27017/...`):

```bash
# seed
docker exec malta-price-compare-backend npm run seed:local-dev

# clear
docker exec malta-price-compare-backend npm run seed:local-dev:clear

# safety tests (no Mongo required)
docker exec malta-price-compare-backend node --test src/scripts/seed-local-dev.test.js
```

The scripts read `MONGODB_URI` from the process environment and **refuse to
run** unless:

- the URI is `mongodb://` (not `mongodb+srv://`)
- every host is one of `localhost`, `127.0.0.1`, `::1`, `mongo`
- the DB name does not match `production`, `*-prod`, `prezzreali-prod`, or `*atlas*`

## Seed catalog

6 products, deterministic ASINs prefixed `B0DEV…`:

| ASIN | Title | Category |
| --- | --- | --- |
| `B0DEVIPH15` | Dev Seed — iPhone 15 Pro 256GB (LOCAL DEV ONLY) | Electronics |
| `B0DEVTV001` | Dev Seed — 55" QLED Smart TV 4K | Electronics |
| `B0DEVHEAD1` | Dev Seed — Wireless ANC Headphones | Electronics |
| `B0DEVCOFF1` | Dev Seed — Espresso Coffee Machine | Home |
| `B0DEVSHAV1` | Dev Seed — Electric Shaver Series 9 | Beauty |
| `B0DEVCONS1` | Dev Seed — Game Console Pro 1TB | Gaming |

Each product carries 4 marketplace rows (DE/IT/FR/ES) with a deterministic
mix of states:

- `available` rows: `basePrice` set, `shippingPriceSource: 'checkout-only'`,
  `totalPrice: null` → classifyOfferConfidence returns
  `DELIVERY_NOT_CONFIRMED`. **Never** `confirmed` or `cart-simulated`.
- `pending` rows: `needsHydration: true` →
  `HYDRATION_PENDING`.
- `unavailable` rows: `availabilityStatus: 'no_malta_shipping'` →
  `DELIVERY_UNAVAILABLE`.

Every document is marked:

```js
{ source: 'DEV_SEED', seeded: true, seedVersion: 'local-dev-v1', seededAt: ISODate }
```

Affiliate URLs use the dev tag `devseed-99` so a stray click never hits
real associate revenue.

## Verification (post-seed)

```bash
curl http://localhost:5001/api/products?limit=3
curl http://localhost:5001/api/products/B0DEVIPH15
curl http://localhost:5001/api/search?q=iphone
curl -i 'http://localhost:5001/api/products?deals=true'
curl http://localhost:5001/api/health
```

Required:

- `/api/products?limit=3` returns 3 dev rows
- `/api/products/B0DEVIPH15` returns the iPhone seed
- `/api/search?q=iphone` includes `B0DEVIPH15`
- `/api/products?deals=true` returns 200 with header `X-Discovery-Disabled: 1`
- `/api/health` shows all worker flags `false`,
  `cronEffectivelyDisabled: true`, `backgroundDispatchEnabled: false`

Browser:

- http://localhost:3001 — homepage shows the 4 featured seed cards
- http://localhost:3001/product/B0DEVIPH15 — full product page renders

## Trust contract

Seed data is **never** production truth. The titles include
`(LOCAL DEV ONLY)` so it is unambiguous in the UI. No row is marked
`confirmed` or `cart-simulated`, so:

- the cheapest-confirmed-total ranking treats every dev row as tier-1
  pending.
- the UI cannot label a dev row "cheapest" or "free shipping".
- per the **Snapshot Preservation Rule**, no `OfferSnapshot` is written
  by the seed.

## When to use

- After `docker-compose up` against an empty local Mongo.
- For local UX work where you need product cards + product pages.
- For demoing the dispatch-leak fix (`X-Discovery-Disabled: 1`) end-to-end.

## When **not** to use

- Against production Atlas (the script refuses).
- For acceptance tests of price truth — these belong in invariant tests
  with controlled fixtures, not against the seed.
- For any flow that requires a confirmed total.
