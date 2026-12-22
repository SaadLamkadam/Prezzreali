# Malta Price Compare - Complete System Architecture

## 🏗️ Overall System Design

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         USER BROWSER / APP                                 │
│                    (React Frontend on Port 3000)                            │
└──────────────────────────┬──────────────────────────────────────────────────┘
                           │
                    API Calls (HTTP)
                           │
        ┌──────────────────┴──────────────────┐
        ↓                                     ↓
┌────────────────────────┐        ┌──────────────────────────┐
│  PHASE 1 ANALYTICS    │        │  PHASE 2 DISCOVERY      │
│  (Frontend Integration) │      │  (Truth-First Engine)    │
├────────────────────────┤        ├──────────────────────────┤
│ POST /api/analytics   │        │ POST /api/discover/search│
│ POST /api/analytics/batch      │ POST /api/discover/resolve
│ GET /api/analytics/metrics     │ GET /api/discover/product/{asin}
│ GET /api/analytics/top-searches│ GET /api/discover/stats
│                        │        │ GET /api/discover/health
│ Purpose:              │        │ POST /api/discover/clear-cache
│ - Track user events   │        │
│ - Funnel metrics      │        │ Purpose:
│ - Conversion rates    │        │ - Discover Amazon products
│ - Search trends       │        │ - Resolve with prices
│                       │        │ - Validate Malta delivery
└───────────┬───────────┘        └────────────┬─────────────┘
            │                                  │
            └──────────────┬───────────────────┘
                           ↓
    ┌──────────────────────────────────────────────────────┐
    │       Express.js Backend Server (Port 5000)         │
    │                                                     │
    │  ┌────────────────────────────────────────────┐   │
    │  │    PHASE 1: Analytics Tracking             │   │
    │  │    - Event logging                         │   │
    │  │    - Funnel conversion                     │   │
    │  │    - Search analytics                      │   │
    │  └────────────────────────────────────────────┘   │
    │                                                     │
    │  ┌────────────────────────────────────────────┐   │
    │  │  PHASE 2: Truth-First Discovery Engine     │   │
    │  │  ┌──────────────────────────────────────┐ │   │
    │  │  │ Discovery Phase (Fuzzy)              │ │   │
    │  │  │ - Search Amazon (Cheerio)            │ │   │
    │  │  │ - Find candidates                    │ │   │
    │  │  │ - Cache 1 hour                       │ │   │
    │  │  └──────────────────────────────────────┘ │   │
    │  │                                            │   │
    │  │  ┌──────────────────────────────────────┐ │   │
    │  │  │ Resolution Phase (Strict)            │ │   │
    │  │  │ - Fetch product pages                │ │   │
    │  │  │ - Extract prices/availability        │ │   │
    │  │  │ - Parse with Cheerio                 │ │   │
    │  │  │ - Cache 24 hours                     │ │   │
    │  │  └──────────────────────────────────────┘ │   │
    │  │                                            │   │
    │  │  ┌──────────────────────────────────────┐ │   │
    │  │  │ Validation: Malta Deliverability     │ │   │
    │  │  │ - Check "Ships to Malta"             │ │   │
    │  │  │ - Verify category allowed            │ │   │
    │  │  │ - Check seller restrictions          │ │   │
    │  │  │ - Estimate shipping cost/time        │ │   │
    │  │  │ - Conservative defaults              │ │   │
    │  │  └──────────────────────────────────────┘ │   │
    │  └────────────────────────────────────────────┘   │
    │                                                     │
    │  ┌────────────────────────────────────────────┐   │
    │  │  PHASE 3 (Coming Soon): Affiliate Links   │   │
    │  │  - Transform Amazon URLs                  │   │
    │  │  - Add affiliate IDs                      │   │
    │  │  - Track commissions                      │   │
    │  └────────────────────────────────────────────┘   │
    │                                                     │
    │  Middleware:                                      │
    │  - CORS, Security Headers, Rate Limiting          │
    │  - Comprehensive Logging (Pino)                   │
    │  - Error Handling & Retries                       │
    └──────────────────────────────────────────────────────┘
                           ↓
    ┌──────────────────────────────────────────────────┐
    │        MongoDB (Port 27017)                      │
    │        10GB Persistent Storage                   │
    │                                                  │
    │  Collections:                                   │
    │  ┌────────────────────────────────────────┐    │
    │  │ analytics_events                       │    │
    │  │ - Track user journeys                  │    │
    │  │ - Event type, timestamp, user          │    │
    │  │ - TTL: 90 days                         │    │
    │  └────────────────────────────────────────┘    │
    │  ┌────────────────────────────────────────┐    │
    │  │ discovery_cache                        │    │
    │  │ - Search results (candidates)          │    │
    │  │ - Query → List of ASINs                │    │
    │  │ - TTL: 1 hour                          │    │
    │  └────────────────────────────────────────┘    │
    │  ┌────────────────────────────────────────┐    │
    │  │ resolution_cache                       │    │
    │  │ - Verified products                    │    │
    │  │ - ASIN + marketplace → Full details    │    │
    │  │ - Prize, availability, Malta delivery │    │
    │  │ - TTL: 24 hours (verified) / 1hr (failed)  │
    │  └────────────────────────────────────────┘    │
    │  ┌────────────────────────────────────────┐    │
    │  │ affiliate_links (Phase 3)              │    │
    │  │ - Store affiliate URLs                 │    │
    │  │ - Associate with products              │    │
    │  │ - Track commission/clicks              │    │
    │  └────────────────────────────────────────┘    │
    └──────────────────────────────────────────────────┘
```

---

## 📋 System Phases Overview

### Phase 1: ✅ Completed - Analytics & Foundation

**Files**:
- `Compare.tsx` - Analytics instrumentation
- `DiscoveryExploration.tsx` - Event tracking
- `analyticsTracker.ts` - Event collection

**Delivers**:
- User behavior tracking
- Funnel conversion metrics
- Search analytics
- Cache performance monitoring

**Status**: Production-ready, integrated into frontend

---

### Phase 2: ✅ Just Completed - Truth-First Discovery

**Files**:
- `backend/src/engines/truth-first-engine.js` - Core discovery/resolution
- `backend/src/engines/malta-deliverability.js` - Malta validation
- `backend/src/engines/amazon-resolver.js` - Product fetching
- `backend/src/routes/scraper.js` - API endpoints (updated)

**Delivers**:
- Product discovery (find candidates)
- Product resolution (verify details)
- Malta deliverability validation
- Transparent timestamps
- Conservative data presentation

**Key Achievement**: Separation of fuzzy discovery from strict resolution

**Status**: Implementation complete, ready for real Amazon scraping

---

### Phase 3: 🔜 Coming Soon - Affiliate Integration

**Will Deliver**:
- Affiliate link transformation
- Commission tracking
- Click-through analytics
- Multiple affiliate network support

**Will Add Endpoints**:
- `POST /api/discover/affiliate-links` - Create affiliate URLs
- `POST /api/affiliate/track-click` - Track commission clicks
- `GET /api/affiliate/stats` - Commission metrics

**Dependencies**: Phase 2 completion, affiliate account setup

---

## 🔄 Data Flow Example

### Complete User Journey

```
1. USER SEARCHES "iphone"
   ├─ Frontend: Input validation
   └─ Send to backend

2. DISCOVERY PHASE (Fast)
   ├─ API: POST /api/discover/search
   ├─ Backend: Check discovery_cache (1 hour)
   ├─ Hit: Return cached candidates (50ms)
   ├─ Miss: Scrape Amazon search results
   ├─ Extract: ASIN, Title, Image, Specs
   ├─ Cache: 1 hour in MongoDB
   └─ Response: 3 iPhone candidates (unverified)

3. FRONTEND SHOWS CANDIDATES
   ├─ Display: "Found 3 products"
   ├─ Show: "Verifying availability..."
   └─ Call next phase

4. RESOLUTION PHASE (Slower - 5-10 seconds)
   ├─ API: POST /api/discover/resolve
   ├─ Backend: For each ASIN:
   │  ├─ Check resolution_cache (24 hour)
   │  ├─ Hit: Return verified product (10ms)
   │  └─ Miss: Fetch Amazon product page
   │     ├─ Axios: HTTP GET
   │     ├─ Cheerio: Parse HTML
   │     ├─ Extract: Price, Availability, Seller
   │     ├─ Malta Check:
   │     │  ├─ Explicit "Ships to Malta"?
   │     │  ├─ Category allowed?
   │     │  ├─ Seller restrictions?
   │     │  └─ Set deliverableToMalta flag
   │     ├─ Cache: 24 hours in MongoDB
   │     └─ Return: Verified product (1-2s per ASIN)
   └─ Response: All 3 products with prices & Malta status

5. FRONTEND FILTERS & DISPLAYS
   ├─ Filter: Only where deliverableToMalta: true
   ├─ Show: 2 products (if 1 not available to Malta)
   ├─ Display:
   │  ├─ Title: "Apple iPhone 15 Pro Max"
   │  ├─ Price: "£999.99" (from UK marketplace)
   │  ├─ Availability: "In Stock"
   │  ├─ Delivery: "5-7 days to Malta"
   │  ├─ Badge: "✓ Verified"
   │  └─ Timestamp: "Last checked: Today 10:35 UTC"
   └─ User can now compare!

6. ANALYTICS TRACKING
   ├─ Event: "comparison_view"
   ├─ Data: Query, candidates, resolved count, Malta count
   ├─ Send to: POST /api/analytics/batch
   └─ Stored in: analytics_events (90 day TTL)

7. PHASE 3 (Future): AFFILIATE TRANSFORMATION
   ├─ When: User clicks "Buy on Amazon"
   ├─ Transform: amazon.co.uk/dp/ASIN
   ├─ To: amazon.co.uk/dp/ASIN?tag=maltapricecompare-21
   ├─ Track: POST /api/affiliate/track-click
   └─ Show you earnings!
```

---

## 🎯 Design Principles

### 1. Truth First
- Never hallucinate products
- Never infer prices
- Conservative defaults ("if unsure, mark NOT deliverable")

### 2. Separation of Concerns
- **Discovery**: Fuzzy search OK
- **Resolution**: Strict verification only
- **Validation**: Malta delivery is sacred

### 3. Transparent Operation
- Always show timestamps
- Show confidence levels
- Explain cache status
- Never claim real-time

### 4. User Trust
- Show when data was verified
- Show when data expires
- Conservative about promises
- Honest about limitations

### 5. Performance
- Multi-level caching (1h discovery, 24h resolution)
- Parallel resolution for multiple ASINs
- Cached data returned in <100ms
- Fresh data fetched in <5s per ASIN

---

## 📊 Technology Stack

### Frontend
- **React** 18+ with Vite
- **TypeScript** for type safety
- **Tailwind CSS** for styling
- **Analytics SDK** for event tracking

### Backend
- **Node.js** 20+ (Alpine)
- **Express.js** for API server
- **Cheerio** for HTML parsing
- **Axios** for HTTP requests
- **Pino** for logging
- **MongoDB** 7.0 for persistence
- **Helmet** for security

### Infrastructure
- **Docker** & **Docker Compose** for local development
- **Kubernetes** for production deployment
- **Makefile** for convenient commands
- **GitHub Actions** for CI/CD (future)

---

## 🚀 Deployment Options

### Development
```bash
docker-compose up -d
# Frontend: http://localhost:3000
# Backend: http://localhost:5000
# MongoDB: localhost:27017
```

### Production
```bash
# Deploy Kubernetes manifests
kubectl apply -f k8s/

# Features:
# - 2-5 replica HPA auto-scaling
# - 10GB persistent MongoDB volume
# - NGINX Ingress with TLS
# - Service discovery & load balancing
```

---

## 📈 Metrics & Monitoring

### Key Metrics to Track

**Discovery Phase**:
- Queries/hour
- Cache hit rate (target: >80%)
- Response time (target: <500ms)

**Resolution Phase**:
- Success rate (target: >90%)
- Average time per ASIN (target: <2s)
- Price extraction success (target: >95%)

**Malta Validation**:
- % products deliverable (target: >60%)
- % with high confidence (target: >80%)
- Top restricted categories

**Overall System**:
- API uptime (target: 99.5%)
- Error rate (target: <1%)
- Average response time (<2s)

### Logging

All components log with Pino:
```
[backend] INFO: Discovery search request (query="iphone")
[backend] INFO: Returning cached discovery candidates
[backend] INFO: Starting resolution phase (asinCount=3)
[backend] INFO: Malta deliverability check (asin=B0DHF4Z89H, canDeliver=true)
```

---

## 🔐 Security Considerations

### Current
- ✅ CORS configured
- ✅ Rate limiting on analytics
- ✅ Security headers (Helmet)
- ✅ Input validation
- ✅ MongoDB authentication
- ✅ HTTPS ready (K8s)

### Production Checklist
- [ ] Configure TLS certificates
- [ ] Rate limit discovery API
- [ ] Implement circuit breaker
- [ ] Monitor for bot patterns
- [ ] Secure sensitive logs
- [ ] Regular security audits
- [ ] DDoS protection

---

## 🎓 What Makes This Special

### Compared to Typical Web Scrapers

| Aspect | Typical Scraper | Malta Price Compare |
|--------|---|---|
| Goal | Completeness | Accuracy |
| Approach | Fast, broad coverage | Careful, precise |
| Data integrity | Best effort | Conservative (never guess) |
| Timestamps | Often omitted | Always shown |
| Malta relevance | After the fact | Built-in validation |
| Trust level | "Maybe works" | "Verified" or "Not available" |

### The Truth-First Philosophy

Instead of trying to scrape everything and guess deliverability, we:
1. Find candidates (fuzzy OK)
2. Verify each candidate rigorously (strict)
3. Validate Malta deliverability explicitly (sacred)
4. Show timestamps transparently
5. Default to safe (when unsure → not deliverable)

This creates a **trustworthy product** that users rely on.

---

## 🎉 Current Status

- ✅ **Phase 1**: Analytics tracking complete
- ✅ **Phase 1**: Docker/Kubernetes infrastructure ready
- ✅ **Phase 2**: Truth-First engine implemented
- ✅ **Phase 2**: Malta deliverability validation
- ✅ **Phase 2**: API endpoints complete
- 🔄 **Phase 2**: Ready for real Amazon scraping
- ⏳ **Phase 3**: Affiliate link integration
- ⏳ **Phase 4**: Production monitoring & CI/CD

---

## 📚 Complete Documentation

| Document | Content |
|----------|---------|
| [PHASE_2_TRUTH_FIRST_ENGINE.md](PHASE_2_TRUTH_FIRST_ENGINE.md) | Complete API spec & design |
| [PHASE_2_QUICK_REFERENCE.md](PHASE_2_QUICK_REFERENCE.md) | Testing guide & curl examples |
| [PHASE_2_IMPLEMENTATION_SUMMARY.md](PHASE_2_IMPLEMENTATION_SUMMARY.md) | Implementation details |
| [DOCKER_K8S_DEPLOYMENT.md](DOCKER_K8S_DEPLOYMENT.md) | Container setup & operations |
| [DEPLOYMENT_CHECKLIST.md](DEPLOYMENT_CHECKLIST.md) | Full deployment reference |
| [PRODUCTION_FEATURES.md](PRODUCTION_FEATURES.md) | Phase 1 production features |

---

## 🚀 Next Immediate Steps

1. **Test Phase 2 locally**
   ```bash
   docker-compose up -d
   curl -X POST http://localhost:5000/api/discover/search \
     -H "Content-Type: application/json" \
     -d '{"query":"iphone"}'
   ```

2. **Integrate with frontend** (Compare.tsx)
   - Use `/api/discover/search` endpoint
   - Filter results by `deliverableToMalta: true`
   - Show verification timestamps

3. **Enable real scraping** (Phase 2b)
   - Configure Playwright/Puppeteer
   - Add proxy rotation
   - Test with actual Amazon products

4. **Implement Phase 3** (Affiliate links)
   - Create affiliate transformation layer
   - Set up affiliate network accounts
   - Track commission earnings

---

## 💡 Why This Architecture?

### Scalability
- Stateless backends (horizontal scaling)
- Caching reduces load (discovery 1h, resolution 24h)
- Database indexing for fast lookups
- Kubernetes auto-scaling ready

### Reliability
- Health checks (liveness, readiness)
- Retry logic with exponential backoff
- Error isolation (one product failure doesn't break search)
- Graceful degradation (show cache if fresh)

### Maintainability
- Clear separation of concerns
- Comprehensive logging
- API versioning ready
- Documentation-first approach

### User Experience
- Fast discovery (cache + parallel)
- Accurate resolution (not rushed)
- Transparent operation (timestamps)
- Malta-first design (only show what works)

---

This is a **production-quality foundation** ready for real Amazon integration and affiliate profit tracking!

