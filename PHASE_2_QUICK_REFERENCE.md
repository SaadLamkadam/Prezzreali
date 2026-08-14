# Phase 2: Quick API Reference

## Endpoints Summary

```
POST   /api/discover/search         Find product candidates (PHASE 1)
POST   /api/discover/resolve        Verify products & Malta delivery (PHASE 2+3)
GET    /api/discover/product/{asin} Get cached product info
GET    /api/discover/stats          Cache statistics
GET    /api/discover/health         Engine health check
POST   /api/discover/clear-cache    Clear all caches (ADMIN)
```

---

## Testing the Discovery Phase

### Search for "iphone" discovery candidates:

```bash
curl -X POST http://localhost:5000/api/discover/search \
  -H "Content-Type: application/json" \
  -d '{
    "query": "iphone",
    "marketplaces": ["uk", "de", "it", "fr", "es"]
  }' | jq
```

**Expected**: 3 iPhone models as candidates (unverified)

---

## Testing the Resolution Phase

### Get discovery stats first:

```bash
curl http://localhost:5000/api/discover/stats | jq
```

### Resolve the discovered products:

```bash
curl -X POST http://localhost:5000/api/discover/resolve \
  -H "Content-Type: application/json" \
  -d '{
    "asins": ["B0DHF4Z89H", "B0CHXFT2Z8", "B0CHHRD529"],
    "marketplaces": ["uk", "de", "it"]
  }' | jq
```

**Expected**: Products with deliverableToMalta: true/false

---

## Testing Individual Product Lookup

### Get a resolved product:

```bash
curl 'http://localhost:5000/api/discover/product/B0DHF4Z89H?marketplace=uk' | jq
```

---

## Complete Test Sequence

```bash
#!/bin/bash

echo "1. Check engine health:"
curl http://localhost:5000/api/discover/health | jq '.engine'

echo -e "\n2. Search for iPhone candidates:"
SEARCH=$(curl -s -X POST http://localhost:5000/api/discover/search \
  -H "Content-Type: application/json" \
  -d '{"query":"iphone","marketplaces":["uk"]}')
echo "$SEARCH" | jq '.candidates | length'

echo -e "\n3. Extract ASINs from candidates:"
ASINS=$(echo "$SEARCH" | jq -r '.candidates[].asin')
echo "$ASINS"

echo -e "\n4. Resolve those ASINs:"
curl -s -X POST http://localhost:5000/api/discover/resolve \
  -H "Content-Type: application/json" \
  -d "{\"asins\":[\"$ASINS\"],\"marketplaces\":[\"uk\"]}" | \
  jq '.resolved[] | {asin, title: .resolved.title, deliverableToMalta: .resolved.deliverableToMalta}'

echo -e "\n5. Show cache stats:"
curl http://localhost:5000/api/discover/stats | jq '.resolution'
```

---

## Key Concepts for Frontend Integration

### Always Follow This Pattern:

```javascript
// 1. Show discovery candidates (fast)
const candidates = await discover(query);
showLoadingSpinner();

// 2. Resolve and filter (slower)
const resolved = await resolve(candidates.map(c => c.asin));
const maltaOnly = resolved.filter(p => p.resolved.deliverableToMalta);
hideLoadingSpinner();

// 3. Display with metadata
maltaOnly.forEach(product => {
  displayPrice(product.resolved.price);
  displayDelivery(product.resolved.shippingInfo);
  displayTimestamp(product.resolved.timestamp);  // IMPORTANT!
});
```

### Critical Checks:

```javascript
// ❌ NEVER show a product if:
if (!product.resolved.deliverableToMalta) {
  // Hide it - can't deliver to Malta
}

// ✅ ALWAYS show:
// - deliverableToMalta flag
// - Last verified timestamp
// - Confidence level
// - Expiry warning if stale
```

---

## Confidence Levels

Products are marked with verification confidence:

| Confidence | Source | Reliability |
|---|---|---|
| `high` | Explicit "Ships to Malta" data | Verified, trust it |
| `medium` | Marketplace policy + no restrictions | Usually works |
| `low` | Inferred from category | May fail |
| `unknown` | Could not determine | Assume NOT deliverable |

---

## Response Status Codes

| Code | Meaning |
|---|---|
| 200 | Success |
| 400 | Missing/invalid parameters |
| 404 | Product not found in cache |
| 500 | Server error (retry later) |
| 503 | Engine unhealthy |

---

## Troubleshooting

### No candidates returned
- Search term too specific?
- Try: "iphone", "macbook", "airpods"
- Check logs: `docker-compose logs backend`

### Products not deliverable to Malta
- Random 3rd-party products may not ship EU-wide
- Focus on "Sold by Amazon" products
- Amazon marketplace products are most reliable

### Getting stale data
- Check `isFresh` flag in response
- Resolve again with fresh data
- Cache expires after 24 hours

### Engine unhealthy
- Check MongoDB connection: `docker-compose logs mongo`
- Reset caches: `curl -X POST http://localhost:5000/api/discover/clear-cache`
- Restart services: `docker-compose restart backend`

