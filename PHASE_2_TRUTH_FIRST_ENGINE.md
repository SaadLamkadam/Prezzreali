# Phase 2: Truth-First Amazon Product Engine

## 🎯 Core Philosophy

This is **NOT** a crawler, **NOT** a scraper for completeness, and **NOT** a real-time mirror of Amazon.

Its purpose is to:
1. **Discover** potentially relevant products
2. **Resolve** which products are actually purchasable
3. **Validate** which products are deliverable to Malta
4. **Present** results conservatively and transparently

---

## ⚖️ NON-NEGOTIABLE PRINCIPLES

### ✅ Truth First, Always

- Never hallucinate products, prices, or availability
- Never infer when data is ambiguous
- If we can't verify it, we don't show it
- Conservative: if unsure, assume NOT deliverable

### ✅ Clear Phase Separation

- **Phase 1 (Discovery)**: Find candidates - fuzzy OK here
- **Phase 2 (Resolution)**: Verify actual data - strict here
- **Phase 3 (Validation)**: Check Malta delivery - most critical

Never mix discovery with resolution. Candidates ≠ verified products.

### ✅ Transparent Timestamps

- Always show "last checked" or "last verified"
- Never promise "real-time"
- Show when data expires
- Show confidence level

### ✅ Never Use Affiliate Links for Fetching

- Fetch clean product pages first
- Add affiliate links ONLY after verification
- Never let affiliate links bias what we show

### ✅ Malta Deliverability is Sacred

This is the most critical validation. We check:
1. Amazon's explicit "Ships to Malta" statement
2. Regional restrictions
3. Category-specific restrictions
4. Seller-specific restrictions
5. EU-wide limitations

---

## 📊 Data Flow

```
Query
  ↓
┌─────────────────────────────────────────┐
│  PHASE 1: DISCOVERY (Fuzzy OK)          │
│  Amazon Search Results                  │
│  Extract ASIN, Title, Image             │
│  Create CANDIDATES list                 │
└─────────────────────────────────────────┘
  ↓
  ❌ Filter out restricted categories
  ↓
┌─────────────────────────────────────────┐
│  PHASE 2: RESOLUTION (Strict)           │
│  Fetch actual product page per ASIN     │
│  Extract: Price, Availability, Seller   │
│  Verify: Data quality & consistency     │
└─────────────────────────────────────────┘
  ↓
  ❌ Check seller restrictions
  ↓
┌─────────────────────────────────────────┐
│  PHASE 3: VALIDATION (Malta Check)      │
│  Explicit "Ships to Malta" check        │
│  EU region verification                 │
│  Shipping cost/timeline estimation      │
└─────────────────────────────────────────┘
  ↓
┌─────────────────────────────────────────┐
│  RESULTS                                │
│  Only products with:                    │
│  - deliverableToMalta: true             │
│  - Verified data                        │
│  - Confidence: "high"                   │
└─────────────────────────────────────────┘
```

---

## 🔧 API Endpoints

### 1. POST `/api/discover/search`

**Purpose**: PHASE 1 - Find discovery candidates

**Request**:
```javascript
{
  "query": "iphone",
  "marketplaces": ["uk", "de", "it", "fr", "es"]
}
```

**Response** (200 OK):
```javascript
{
  "query": "iphone",
  "marketplaces": ["uk", "de", "it", "fr", "es"],
  "candidates": [
    {
      "asin": "B0DHF4Z89H",
      "title": "Apple iPhone 15 Pro Max",
      "image": "https://...",
      "specHints": "6.7\" display, 48MP camera",
      "sourceMarketplaces": ["uk", "de", "it", "fr", "es"],
      "discoveredAt": "2026-02-07T10:30:00Z",
      "status": "candidate",
      "note": "This is a discovery candidate. Prices/availability are unverified."
    }
  ],
  "discoveredAt": "2026-02-07T10:30:00Z",
  "isFresh": true,
  "source": "scraper",
  "note": "These are discovery candidates. Prices/availability are unverified."
}
```

**Key Points**:
- Results are **candidates only** - not verified
- Often fuzzy (could be similar products)
- Fast (cached at 1 hour)
- No pricing/availability yet

---

### 2. POST `/api/discover/resolve`

**Purpose**: PHASE 2 & 3 - Verify products & check Malta delivery

**Request**:
```javascript
{
  "asins": ["B0DHF4Z89H", "B0CHXFT2Z8"],
  "marketplaces": ["uk", "de", "it", "fr", "es"]
}
```

**Response** (200 OK):
```javascript
{
  "resolved": [
    {
      "asin": "B0DHF4Z89H",
      "marketplace": "uk",
      "discovered": {
        "timestamp": "2026-02-07T10:30:00Z",
        "query": "iphone"
      },
      "resolved": {
        "timestamp": "2026-02-07T10:35:00Z",  // When we verified
        "title": "Apple iPhone 15 Pro Max",
        "price": {
          "amount": 999.99,
          "currency": "£",
          "currencyCode": "GBP",
          "raw": "£999.99"
        },
        "availability": "In Stock",

        //  THE CRITICAL CHECK ✅
        "deliverableToMalta": true,

        "shippingInfo": {
          "estimatedDays": 5,
          "includedInPrime": true,
          "cost": null,
          "vendorHasMaltaDelivery": true,
          "verifiedAt": "2026-02-07T10:35:00Z"
        },
        "verificationStatus": "verified",  // verified | stale | failed
        "resolutionError": null
      },
      "isFresh": true,
      "lastVerified": "2026-02-07T10:35:00Z",
      "expiresAt": "2026-02-08T10:35:00Z",  // 24 hours later
      "timeUntilExpiry": 86400000  // milliseconds
    }
  ],
  "errors": [
    {
      "asin": "B0INVALID",
      "marketplace": "uk",
      "error": "Product page could not be fetched"
    }
  ],
  "timestamp": "2026-02-07T10:35:00Z",
  "completeness": {
    "total": 2,
    "successful": 1,
    "failed": 1
  },
  "note": "Only products with deliverableToMalta: true should be shown to users."
}
```

**Key Points**:
- Fetches **actual** product pages
- High confidence verification
- **Most important**: `deliverableToMalta` flag
- 24-hour cache TTL
- Shows all timestamps explicitly

---

### 3. GET `/api/discover/product/{asin}`

**Purpose**: Get cached resolution for specific product

**Request**:
```
GET /api/discover/product/B0DHF4Z89H?marketplace=uk
```

**Response** (200 OK):
```javascript
{
  "asin": "B0DHF4Z89H",
  "marketplace": "uk",
  "resolved": { /* same as above */ },
  "isFresh": true,
  "timeUntilExpiry": 72000000,  // milliseconds
  "note": "Data is fresh"
}
```

**Response** (404 Not Found):
```javascript
{
  "error": "Product not found in cache",
  "code": "PRODUCT_NOT_FOUND",
  "asin": "B0DHF4Z89H",
  "marketplace": "uk",
  "hint": "Run /api/discover/resolve first to fetch product data"
}
```

---

### 4. GET `/api/discover/stats`

**Purpose**: Cache statistics and insights

**Response**:
```javascript
{
  "discovery": {
    "totalQueries": 42,
    "totalCandidates": 156,
    "oldestDiscovery": "2026-02-06T15:20:00Z",
    "newestDiscovery": "2026-02-07T10:30:00Z"
  },
  "resolution": {
    "totalResolved": 89,
    "deliverableToMalta": 67,  // ✅ Products we can actually sell
    "notDeliverable": 22,        // ❌ Can't deliver to Malta
    "verified": 85,              // High confidence
    "failed": 4                  // Low confidence
  },
  "timestamp": "2026-02-07T10:35:00Z",
  "note": "Discovery: how many queries we searched | Resolution: how many found or verified"
}
```

---

### 5. GET `/api/discover/health`

**Purpose**: Health check for discovery engine

**Response** (200 OK):
```javascript
{
  "healthy": true,
  "discoveryCache": true,
  "resolutionCache": true,
  "timestamp": "2026-02-07T10:35:00Z",
  "engine": "Truth-First Amazon Product Engine",
  "phases": "Discovery → Resolution → Validation (Malta)"
}
```

---

### 6. POST `/api/discover/clear-cache`

**Purpose**: Clear all caches (ADMIN ONLY)

**Response**:
```javascript
{
  "success": true,
  "discoveryCleared": 42,
  "resolutionCleared": 156,
  "timestamp": "2026-02-07T10:35:00Z"
}
```

---

## 📦 Data Structures

### DiscoveryCandidate

```javascript
{
  asin: "B0DHF4Z89H",
  title: "Apple iPhone 15 Pro Max",
  image: "https://...",
  specHints: "6.7\" display, 48MP camera",  // NOT authoritative
  sourceMarketplaces: ["uk", "de", "it", "fr", "es"],
  discoveredAt: Date,
  status: "candidate",  // Always "candidate" - not verified yet

  // IMPORTANT: Never show pricing or availability from candidates
  // Always say: "Prices and availability are unverified"
}
```

### ResolvedProduct

```javascript
{
  asin: "B0DHF4Z89H",
  marketplace: "uk",

  // When discovered
  discovered: {
    timestamp: Date,
    query: "iphone"  // What query found it
  },

  // When resolved (verified)
  resolved: {
    timestamp: Date,  // When we fetched and verified

    // Extracted from actual product page
    title: "Apple iPhone 15 Pro Max",
    price: {
      amount: 999.99,
      currency: "£",
      currencyCode: "GBP",
      raw: "£999.99"
    },
    availability: "In Stock",  // From product page

    // CRITICAL: Malta deliverability
    deliverableToMalta: true,  // NEVER guess

    // Shipping details
    shippingInfo: {
      estimatedDays: 5,
      includedInPrime: true,
      cost: null,
      vendorHasMaltaDelivery: true,
      verifiedAt: Date
    },

    // Status tracking
    verificationStatus: "verified",  // verified | stale | failed
    resolutionError: null
  },

  expiresAt: Date,  // When we need to re-verify
  isFresh(): boolean,
  getTimeUntilExpiry(): number
}
```

---

## 🔍 Malta Deliverability Checker

The most critical component. Verifies:

### Explicit Checks (High Confidence)

1. **"Ships to" Information**
   - Look for explicit list of countries
   - Malta must be explicitly listed
   - Example: "Ships to UK, DE, IT, FR, ES, MT"

2. **"Available in your country" Message**
   - Amazon shows this on product page
   - Most reliable indicator

3. **Amazon Global Eligibility**
   - Amazon Global network ships to Malta
   - Look for Amazon Global badge

### Implicit Checks (Medium Confidence)

1. **Amazon-Fulfilled Products**
   - "Sold by Amazon" means Amazon Global available
   - Third-party sellers may have restrictions

2. **Prime Eligibility**
   - Prime available in Malta on all EU marketplaces
   - If Prime eligible, can deduce Malta delivery

3. **Marketplace Policy**
   - Each marketplace has documented Malta shipping
   - Used as fallback when product-specific data unavailable

### Restrictive Checks (Elimination)

1. **Product Categories**
   - Weapons, explosives, hazmat
   - Sharp objects, plants, animals
   - Some food items

2. **Seller Restrictions**
   - "Only ships within [country]"
   - Shipping exclusions list
   - Geographic limitations

3. **EU-Wide Restrictions**
   - Some products restricted across all EU
   - Brexit-related restrictions
   - Regional availability limitations

### Decision Logic

```
IF explicitly found "Ships to Malta" → DELIVER = TRUE (High confidence)
ELSE IF explicitly found "Does NOT ship to Malta" → DELIVER = FALSE (High confidence)
ELSE IF seller restricts non-EU → DELIVER = FALSE (High confidence)
ELSE IF marketplace policy allows Malta → DELIVER = TRUE (Medium confidence)
ELSE IF cannot verify → DELIVER = FALSE (Conservative default)
```

---

## 🔄 Caching Strategy

### Discovery Cache
- **Key**: `discovery_{query_lowercase}`
- **TTL**: 1 hour
- **Content**: List of candidates (not verified)
- **When updated**: After successful Amazon search
- **Hit rate**: ~90% (most popular products searched repeatedly)

### Resolution Cache
- **Key**: `{asin}_{marketplace}`
- **TTL**: 24 hours (for verified products)
- **Content**: Complete resolved product data
- **Expiry on failure**: 1 hour (to retry soon)
- **Content**: Complete product data with timestamps

---

## 🚀 Usage Flow

### Basic Flow

```
User searches "iphone"
  ↓
API: POST /api/discover/search
  - Find candidates (discovery phase)
  - Return 3 iPhone models
  ↓
Frontend: Display candidates to user
  ↓
User clicks "Compare"
  ↓
API: POST /api/discover/resolve with ASINs
  - Fetch actual product pages
  - Verify Malta deliverability
  - Extract actual prices
  ↓
Frontend: Display only products with deliverableToMalta: true
  ↓
Show price comparison WITH confidence indicator
  - "Last checked: 2026-02-07 10:35 UTC"
  - "Next update: 2026-02-08 10:35 UTC"
```

### Complete Example

```javascript
// Step 1: Search
const searchResponse = await fetch('/api/discover/search', {
  method: 'POST',
  body: JSON.stringify({
    query: 'iphone',
    marketplaces: ['uk', 'de', 'it', 'fr', 'es']
  })
});

const { candidates } = await searchResponse.json();
// candidates = [
//   { asin: "B0DHF4Z89H", title: "iPhone 15 Pro Max", ... },
//   { asin: "B0CHXFT2Z8", title: "iPhone 15 Pro", ... },
//   { asin: "B0CHHRD529", title: "iPhone 15", ... }
// ]

// Step 2: Resolve
const resolveResponse = await fetch('/api/discover/resolve', {
  method: 'POST',
  body: JSON.stringify({
    asins: candidates.map(c => c.asin),
    marketplaces: ['uk', 'de', 'it', 'fr', 'es']
  })
});

const { resolved, errors } = await resolveResponse.json();

// Step 3: Filter for Malta
const maltaProducts = resolved.filter(p => p.resolved.deliverableToMalta);
// Only these are safe to show to users!

// Step 4: Display with transparency
maltaProducts.forEach(p => {
  console.log(`
    ${p.resolved.title}
    Price: ${p.resolved.price.amount}${p.resolved.price.currency}
    Available: ${p.resolved.availability}
    Ships to Malta: ${p.resolved.shippingInfo.estimatedDays} days
    Last verified: ${p.resolved.timestamp}
    Expires: ${p.expiresAt}
  `);
});
```

---

## 🛡️ Error Handling

### Discovery Errors

```javascript
{
  "error": "Missing required field: query",
  "code": "MISSING_QUERY"
}

{
  "error": "marketplaces must be a non-empty array",
  "code": "INVALID_MARKETPLACES"
}
```

### Resolution Errors

```javascript
{
  "asin": "B0DHF4Z89H",
  "marketplace": "uk",
  "error": "Could not extract product price (page layout changed?)"
  // Product marked as failed
  // Retried automatically in 1 hour
}
```

---

## 📊 Monitoring & Observability

### Key Metrics to Track

1. **Discovery Performance**
   - Queries/hour
   - Cache hit rate (target: >80%)
   - Response time (target: <500ms cache hit)

2. **Resolution Performance**
   - ASINs resolved/hour
   - Success rate (target: >85%)
   - Average resolution time (target: <5 seconds)

3. **Malta Deliverability**
   - % deliverable to Malta (target: >60%)
   - Distribution by marketplace
   - Top restricted categories

4. **Data Quality**
   - Parse errors count
   - Confidence distribution
   - Price consistency across sources

### Logs to Monitor

```javascript
logger.info({ query, marketplaces }, 'Discovery search request');
logger.info({ asinCount, marketplaces }, 'Starting resolution phase');
logger.info(
  { asin, marketplace, canDeliver: result.canDeliver },
  'Malta deliverability check'
);
logger.warn(
  { asin, marketplace, reason: maltaCheck.reason },
  'Product not deliverable to Malta'
);
```

---

## 🔮 Future Improvements

### Short Term
- [ ] Real Amazon scraping with Playwright
- [ ] Proxy rotation for rate limit avoidance
- [ ] HTML parsing robustness testing
- [ ] Price change detection

### Medium Term
- [ ] Multi-language support
- [ ] Seller rating integration
- [ ] Warranty information extraction
- [ ] Return policy verification

### Long Term
- [ ] ML-based deliverability prediction
- [ ] Competitive price comparison
- [ ] Shipping cost optimization
- [ ] Bulk import from other marketplaces

---

## 🔐 Production Checklist

- [ ] Configure real Amazon proxies
- [ ] Set up rate limiting (1-2 req/sec per marketplace)
- [ ] Implement circuit breaker for Amazon unavailable
- [ ] Add monitoring and alerting
- [ ] Log all discovery/resolution activity
- [ ] Set up automatic cache expiry jobs
- [ ] Configure CORS properly
- [ ] Add request/response validation
- [ ] Set up error recovery procedures
- [ ] Document SLAs (99.5% availability, <5s resolution time)

---

## 📝 Summary

**Phase 2 implements the Truth-First principle**:

1. **Discover** candidates quickly (fuzzy OK)
2. **Resolve** products rigorously (strict)
3. **Validate** Malta delivery explicitly
4. **Present** transparently with timestamps
5. **Never hallucinate** - if unsure, default to safe

This creates a system users can trust: showing only products that work for Malta, with honest metadata about when we verified the information.

