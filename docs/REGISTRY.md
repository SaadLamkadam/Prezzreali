# PrezzReali Developer Registry

Index of all documentation. Start here. Each entry is one line — click through to the full document.

---

## Architecture & Design

| Document | Contents |
|---|---|
| [ARCHITECTURE_MAP.md](ARCHITECTURE_MAP.md) | Runtime topology, request lifecycle (search + hydration), MongoDB collections, deployment info, Malta proxy, circuit breaker |
| [MODULE_REGISTRY.md](MODULE_REGISTRY.md) | Every major backend and frontend module: what it does, what it owns, exports, dependencies, risks, how to extend |
| [ROUTE_REGISTRY.md](ROUTE_REGISTRY.md) | All frontend routes and backend API endpoints with method, auth, rate limits, request/response shapes |
| [DECISION_LOG.md](DECISION_LOG.md) | Architectural and product decisions with reasoning: why Railway, why MongoDB, why Malta proxy is mandatory, why no Maltese retailers |

---

## Data

| Document | Contents |
|---|---|
| [DATA_REGISTRY.md](DATA_REGISTRY.md) | Every price-related field: type, source, nullability, trust implication, display rules, debugging notes. Trust state mapping. MongoDB document schemas. |

---

## User Flows & UX

| Document | Contents |
|---|---|
| [UX_FLOW_REGISTRY.md](UX_FLOW_REGISTRY.md) | 7 user flows: landing, search, product detail, recheck, price alert, URL submission, admin. Loading/empty/error states. Mobile behaviors. |

---

## Engineering Standards

| Document | Contents |
|---|---|
| [INVARIANTS.md](INVARIANTS.md) | 10 non-negotiable rules. Violating any is a P0 defect. Each has the file/line where it's enforced and the test that proves it. |
| [LEGAL_COMPLIANCE.md](LEGAL_COMPLIANCE.md) | Legal/GDPR/Amazon Associates compliance: pages, sub-processors, email DNS, what must stay in sync. |
| [KNOWN_GAPS.md](KNOWN_GAPS.md) | 16 documented gaps classified P0/P1/P2. Read before autonomous work to avoid building on broken foundations. |
| [IMPLEMENTATION_GUIDE.md](IMPLEMENTATION_GUIDE.md) | 6 implementation recipes: add marketplace, add product field, add price source, change ranking logic, add frontend page, add analytics |
| [TESTING_GUIDE.md](TESTING_GUIDE.md) | All test files and what they prove. Backend/frontend/E2E test commands. What is NOT covered. How to add extraction regression fixtures. |
| [DEBUGGING_GUIDE.md](DEBUGGING_GUIDE.md) | Symptom-first debugging for 9 common failure modes: no results, wrong prices, hydration stuck, affiliate links broken, mobile layout broken, canary failing |

---

## Operations & Release

| Document | Contents |
|---|---|
| [RELEASES.md](RELEASES.md) | Release record per shipped version: commit, deploy ids, verified endpoints, accepted gaps, production policy. |
| [PRODUCTION_SMOKE_CHECKLIST.md](PRODUCTION_SMOKE_CHECKLIST.md) | 10-step post-deploy smoke checklist. No secrets, no scraping, no DB mutation. Use after any production deploy. |
| [OPS_RUNBOOK.md](OPS_RUNBOOK.md) | Vercel/Railway deploy paths, health probes, symptom-action table, prerequisites before enabling workers. |

---

## Agent Startup

| Document | Contents |
|---|---|
| [AGENT_CONTEXT.md](AGENT_CONTEXT.md) | Compressed startup context for autonomous agents. Replaces reading all architecture files individually. Read this first in any new agent session. |

---

## Machine-Readable

| File | Contents |
|---|---|
| [project.registry.json](project.registry.json) | Full machine-readable module, route, and field registry for tooling and agents |

---

## Quick Reference

**I need to understand the codebase for the first time:**
→ Start with [ARCHITECTURE_MAP.md](ARCHITECTURE_MAP.md), then [AGENT_CONTEXT.md](AGENT_CONTEXT.md)

**I need to add a new feature:**
→ [IMPLEMENTATION_GUIDE.md](IMPLEMENTATION_GUIDE.md) → pick the closest recipe

**A price looks wrong:**
→ [DEBUGGING_GUIDE.md](DEBUGGING_GUIDE.md) → "Prices appear wrong or missing"

**I need to understand what a field means:**
→ [DATA_REGISTRY.md](DATA_REGISTRY.md)

**I need to know which tests to run:**
→ [TESTING_GUIDE.md](TESTING_GUIDE.md)

**I'm starting an autonomous agent task:**
→ [AGENT_CONTEXT.md](AGENT_CONTEXT.md) — load this at the top of the task prompt
