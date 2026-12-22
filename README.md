# 🇲🇹 Malta Price Compare

**A Truth-First Amazon Price Comparison Platform for Malta**

Find products on Amazon EU marketplaces and verify they're actually deliverable to Malta with transparent pricing and delivery information.

---

## 🚀 Quick Start

### Local Development with Docker

**Live Deployment:** [prezzreali.mt](https://prezzreali.mt) (Vercel Serverless Functions comparing Amazon DE, IT, FR, and ES prices with Malta shipping labeled at checkout).

```bash
# Clone repository
git clone https://github.com/SaadLamkadam/malta-price-compare.git
cd malta-price-compare

# Start all services (frontend, backend, MongoDB)
docker-compose up -d

# Wait for services to be ready (~30 seconds)
docker-compose logs -f

# Open in browser
# Frontend: http://localhost:3001
# Backend API: http://localhost:5001
```

### Using Make (Recommended)

```bash
# Quick start with one command
make quick

# Or step by step
make build      # Build Docker images
make up         # Start services
make logs       # Watch logs
make test       # Run all tests
```

### Local Development (Without Docker)

```bash
# Frontend
npm install
npm run dev     # Starts on http://localhost:5173

# Backend (in separate terminal)
cd backend
npm install
npm run dev     # Starts on http://localhost:5001

# Ensure MongoDB is running
# Or use Docker just for MongoDB:
docker run -d -p 27017:27017 mongo:7.0 mongod --auth
```

---

## 📋 What Is This?

Malta Price Compare is a **truth-first product discovery platform** that:

1. **Discovers** products on Amazon EU marketplaces (DE, IT, FR, ES)
2. **Resolves** actual prices and availability by fetching real product pages
3. **Validates** Malta deliverability with explicit checks
4. **Shows** transparent timestamps so you know when data was verified

**Key principle**: Never hallucinate, never infer, never promise real-time. Only show verified data.

---

## 📚 Project Phases

### Phase 1: ✅ Foundation & Analytics (Complete)
- Frontend analytics tracking (events, conversions, funnels)
- Docker/Kubernetes infrastructure setup
- MongoDB integration
- Health check endpoints
- **Status**: Production-ready

### Phase 2: ✅ Truth-First Discovery (Complete)
- Product discovery engine (search Amazon)
- Product resolution (fetch & parse real data)
- Malta deliverability validation
- Multi-level caching strategy
- Comprehensive API endpoints
- **Status**: Implementation complete, ready for real Amazon integration

### Phase 3: ✅ Affiliate Links (Live)
- Amazon Associates affiliate URL transformation (EU: DE/IT/FR/ES)
- Click tracking via affiliate URLs
- Affiliate tag validation in CI and pre-deploy

### Phase 4: ✅ Production Deployment (Live)
- Deployed on Vercel (frontend) + Railway (backend) + MongoDB Atlas
- GitHub Actions CI/CD pipeline with release gate
- Canary health checks, circuit breaker, alert emails
- Pino structured logging

---

## 📖 Documentation

### Core Documentation
- **[PHASE_2_TRUTH_FIRST_ENGINE.md](PHASE_2_TRUTH_FIRST_ENGINE.md)** - Complete API specification and design (START HERE)
- **[PHASE_2_QUICK_REFERENCE.md](PHASE_2_QUICK_REFERENCE.md)** - Testing guide with curl examples
- **[PHASE_2_COMPLETE.md](PHASE_2_COMPLETE.md)** - Implementation summary
- **[SYSTEM_ARCHITECTURE.md](SYSTEM_ARCHITECTURE.md)** - Overall system design

### Deployment & Operations
- **[OPS.md](OPS.md)** — **Canonical operations runbook** (topology, deploy, rollback, canary, runbooks)
- **[BASELINES.md](BASELINES.md)** — Expected ranges and alert thresholds
- **[TRUTH_REGISTRY.md](TRUTH_REGISTRY.md)** — Data integrity invariants and audit log
- **[docs/SET_AND_LEAVE_PRODUCT_GAP_ANALYSIS.md](docs/SET_AND_LEAVE_PRODUCT_GAP_ANALYSIS.md)** — Gap analysis for unattended operation

### Legacy (historical reference only)
- ~~[DOCKER_K8S_DEPLOYMENT.md](DOCKER_K8S_DEPLOYMENT.md)~~ — Early prototype deployment
- ~~[DEPLOYMENT_CHECKLIST.md](DEPLOYMENT_CHECKLIST.md)~~ — Early prototype checklist
- ~~[DOCKER_K8S_SUMMARY.md](DOCKER_K8S_SUMMARY.md)~~ — Early prototype quick reference

---

## 🔧 Technology Stack

### Frontend
- React 18+ with Vite
- TypeScript for type safety
- Tailwind CSS styling
- Event tracking

### Backend
- Node.js 20+ (Alpine)
- Express.js API server
- Cheerio for HTML parsing
- Axios for HTTP
- Pino for logging
- MongoDB 7.0 persistence

### Infrastructure
- Docker & Docker Compose
- Kubernetes manifests
- Makefile for operations
- GitHub for version control

---

## 🎯 API Endpoints

### Discovery Phase (Phase 2)

```
POST   /api/discover/search         Find product candidates
POST   /api/discover/resolve        Verify products & Malta delivery
GET    /api/discover/product/{asin} Get cached product
GET    /api/discover/stats          Cache statistics
GET    /api/discover/health         Health check
POST   /api/discover/clear-cache    Clear caches (admin)
```

### Analytics Phase (Phase 1)

```
POST   /api/analytics               Log single event
POST   /api/analytics/batch         Batch upload events
GET    /api/analytics/metrics       Funnel metrics
GET    /api/analytics/top-searches  Top search queries
```

### Testing Endpoints

```
GET    /health                      Service health
GET    /health/live                 Liveness probe
GET    /health/ready                Readiness probe
```

---

## 🧪 Testing

### Unit Tests
```bash
npm test                    # Frontend tests
cd backend && npm test      # Backend tests
```

### Integration Tests
```bash
bash scripts/test-docker.sh # Full test suite
```

### Manual API Testing
```bash
# Test discovery search
curl -X POST http://localhost:5001/api/discover/search \
  -H "Content-Type: application/json" \
  -d '{"query":"iphone"}'

# Test resolution
curl -X POST http://localhost:5001/api/discover/resolve \
  -H "Content-Type: application/json" \
  -d '{"asins":["B0DHF4Z89H"]}'

# Check stats
curl http://localhost:5001/api/discover/stats | jq
```

See [PHASE_2_QUICK_REFERENCE.md](PHASE_2_QUICK_REFERENCE.md) for complete testing guide.

---

## 🛠️ Common Commands

### Docker Operations
```bash
make build              # Build Docker images
make up                 # Start services
make down               # Stop services
make logs               # View logs
make ps                 # List containers
make clean              # Remove volumes
```

### Testing & Validation
```bash
make test               # Run full test suite
make test-health        # Health checks only
make test-analytics     # Analytics endpoints
make test-scraper       # Discovery endpoints
```

### Kubernetes
```bash
make k8s-deploy         # Deploy to K8s cluster
make k8s-status         # Check K8s status
make k8s-logs           # View K8s logs
```

For complete Makefile reference, run:
```bash
make help
```

---

## 📊 System Architecture

```
┌────────────────────────────────┐
│    Frontend (React + Vite)     │
│    Port 3001 (Docker) / 5173 (dev) │
└─────────────┬──────────────────┘
              │ API Calls
    ┌─────────┴─────────┐
    ↓                   ↓
┌──────────────┐  ┌──────────────┐
│  Phase 1     │  │  Phase 2     │
│  Analytics   │  │  Discovery   │
└──────────────┘  └──────────────┘
    │                   │
    └─────────┬─────────┘
              ↓
┌────────────────────────────────┐
│  Express.js Backend API        │
│  Port 5001                     │
│                                │
│  - Analytics tracking          │
│  - Discovery search            │
│  - Product resolution          │
│  - Malta validation            │
│  - Error handling              │
└─────────────┬──────────────────┘
              │
              ↓
┌────────────────────────────────┐
│  MongoDB 7.0                   │
│  Port 27017                    │
│                                │
│  Collections:                  │
│  - analytics_events (90d TTL)  │
│  - discovery_cache (1h TTL)    │
│  - resolution_cache (24h TTL)  │
│  - affiliate_links (Phase 3)   │
└────────────────────────────────┘
```

---

## 🎯 Malta Price Compare Philosophy

### The "Truth-First" Approach

1. **Discover** - Find candidate products (fuzzy OK)
2. **Resolve** - Verify actual product data (strict)
3. **Validate** - Check Malta deliverability (sacred)
4. **Show** - Transparent with timestamps
5. **Deliver** - Only verified data to users

### Core Principles

✅ **Never hallucinate** - No made-up products or prices
✅ **Never infer** - No guessing about deliverability
✅ **Always transparent** - Show verification timestamps
✅ **Malta first** - Deliverability is the #1 check
✅ **Conservative** - When unsure, mark NOT deliverable

---

## 🚀 Getting Started

### 1. Understanding the System

Start with these in order:
1. [SYSTEM_ARCHITECTURE.md](SYSTEM_ARCHITECTURE.md) - Overview
2. [PHASE_2_TRUTH_FIRST_ENGINE.md](PHASE_2_TRUTH_FIRST_ENGINE.md) - API spec
3. [PHASE_2_QUICK_REFERENCE.md](PHASE_2_QUICK_REFERENCE.md) - Testing

### 2. Local Testing

```bash
# Start services
docker-compose up -d

# Test health
curl http://localhost:5001/health

# Run full test suite
bash scripts/test-docker.sh
```

### 3. Frontend Integration

The frontend can now:
- Call `/api/discover/search` to find products
- Call `/api/discover/resolve` to verify and get prices
- Filter by `deliverableToMalta: true`
- Show verification timestamps to users

### 4. Real Amazon Integration

To enable real Amazon scraping:
1. Install Playwright/Puppeteer
2. Configure proxy rotation
3. Set `ENABLE_SCRAPER=true` in `.env`
4. Test with live Amazon products

---

## 📈 Metrics & Monitoring

### Available Metrics

```
GET /api/discover/stats
```

Returns:
- Total queries searched
- Total candidates found
- Total products resolved
- Products deliverable to Malta
- Verification success rate
- Cache statistics

### Health Checks

```
GET /health              # Full health status
GET /health/live         # Kubernetes liveness probe
GET /health/ready        # Kubernetes readiness probe
```

---

## 🔐 Security

### Current (Built In)
- ✅ CORS configured
- ✅ Rate limiting
- ✅ Security headers (Helmet)
- ✅ Input validation
- ✅ Error handling
- ✅ Logging & monitoring

### Production Checklist
- [ ] Enable HTTPS/TLS
- [ ] Configure API key auth
- [ ] Set up WAF (Web Application Firewall)
- [ ] Enable CORS restrictions
- [ ] Configure rate limits per IP
- [ ] Set up DDoS protection
- [ ] Security audit

---

## 🐛 Troubleshooting

### Services Won't Start
```bash
# Full reset
docker-compose down -v
docker-compose build --no-cache
docker-compose up -d
```

### Port Already in Use
```bash
# Use different ports
FRONTEND_PORT=8080 BACKEND_PORT=8081 docker-compose up -d
```

### API Errors
```bash
# Check logs
docker-compose logs backend

# Reset caches (admin endpoint)
curl -X POST http://localhost:5001/api/discover/clear-cache
```

For more help, see:
- [DOCKER_K8S_DEPLOYMENT.md](DOCKER_K8S_DEPLOYMENT.md) - Deployment troubleshooting
- [PHASE_2_QUICK_REFERENCE.md](PHASE_2_QUICK_REFERENCE.md) - API testing guide
- Check backend logs: `docker-compose logs -f backend`

---

## 📝 Development Workflow

### Adding a Feature

1. Create a feature branch
2. Make changes to frontend/backend
3. Test locally: `make test`
4. Push and create PR
5. GitHub Actions CI/CD runs tests
6. Deploy to staging
7. Merge to main

### Making API Changes

1. Update backend route in `backend/src/routes/`
2. Update documentation in relevant `.md` file
3. Test with curl examples
4. Update frontend integration
5. Test end-to-end

---

## 📚 Learn More

- **AWS/Cloud**: See deployment guides
- **React**: Frontend code in `src/`
- **Node.js**: Backend code in `backend/src/`
- **Database**: MongoDB schema in `backend/init-mongo.js`
- **Kubernetes**: YAML files in `k8s/`

---

## 🤝 Contributing

1. Read the documentation
2. Understand the current phase
3. Create feature branch
4. Make changes & test locally
5. Create pull request with description
6. Wait for review & CI/CD
7. Merge when approved

---

## 📞 Support

For issues or questions:
1. Check [Troubleshooting](#-troubleshooting) section
2. Review relevant documentation file
3. Check Docker logs: `docker-compose logs backend`
4. Check MongoDB connection
5. Verify environment variables

---

## 📄 License

MIT - See LICENSE file

---

## 🎉 Status

- ✅ **Phase 1**: Analytics & Infrastructure Complete
- ✅ **Phase 2**: Truth-First Discovery Engine Complete
- ✅ **Phase 2b**: Real Amazon Scraping Live (DE/IT/FR/ES)
- ✅ **Phase 3**: Affiliate Links Live
- ✅ **Phase 4**: Production Deployment Live (prezzreali.mt)

---

**Last Updated**: May 2026
**Current Phase**: Production — all phases complete
**Maintainers**: Malta Price Compare Team
