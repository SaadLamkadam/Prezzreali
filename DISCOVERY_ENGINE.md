# 🔍 Discovery Search Engine Implementation

> Implementing the Complete UX Flow for Generic Product Queries (Exploration → Selection → Comparison)

## Overview

This implementation adds a **Discovery Search Engine** that transforms how users interact with generic product queries. Instead of showing confusing search results or "no products found" messages, the system now:

1. **Detects generic queries** (e.g., "iphone", "macbook")
2. **Explores available models** across Amazon marketplaces
3. **Lets users select a specific model**
4. **Transitions to price comparison** with full confidence

## Architecture

### Core Modules

#### 1. **Discovery Engine** (`src/lib/discoveryEngine.ts`)

The heart of the system - discovers candidate products across marketplaces.

**Key Functions:**
- `discoverProducts(query, marketplaces)` - Main discovery function
- `groupCandidatesByModel(candidates)` - Groups candidates by model
- `getUniqueProductModels(candidates)` - Deduplicates results

**Contract:**
```typescript
{
  query: string,
  candidates: Array<{
    asin: string,
    marketplace: string,
    title: string,
    image_url: string | null,
    detected_model: string | null,      // Conservative extraction only
    detected_generation: number | null,
    detected_screen_size: number | null,
    source: "search"
  }>
}
```

**Critical Promises:**
- ✗ NO final availability assertions
- ✗ NO price calculations
- ✗ NO affiliate links
- ✗ NO delivery claims
- ✓ ALL results treated as candidates

#### 2. **Generic Query Detector** (`src/lib/genericQueryDetector.ts`)

Identifies whether a search is for a brand/category (generic) or a specific model.

**Key Functions:**
- `isGenericQuery(query)` - Returns detection result with reason
- `extractBrand(query)` - Extracts brand name for UI messaging
- `getExplorationMessage(brand)` - User-friendly messaging

**Logic:**
```
"iphone" → GENERIC (triggers exploration)
"iPhone 15 Pro" → SPECIFIC (triggers comparison)
"macbook" → GENERIC
"macbook pro 16" → SEMI-SPECIFIC (still exploration, more refined)
```

**Messages Include:**
- Browsing phase: "We're exploring Amazon marketplaces..."
- No false promises about availability or pricing
- Clear call-to-action to select a model

#### 3. **Exploration Component** (`src/components/DiscoveryExploration.tsx`)

**ÉTAPE 1** - The discovery/browsing UI

**Features:**
- Model cards showing name, image, specs (generation, screen size)
- "Model overview • Availability checked after selection" subtitle
- No prices, no alerts, no delivery promises
- Clean grid layout with hover effects

**States:**
- Loading: Shows spinner while discovering
- Results: Grid of model cards
- Error: Clear message about no results
- Empty: Helpful fallback text

#### 4. **Transition Component** (`src/components/DiscoveryTransition.tsx`)

**ÉTAPE 2** - Brief loading state during model selection

**Features:**
- Spinner animation
- User-friendly message: "Checking availability for [model]..."
- Auto-completes to show resolver (no manual user action needed)

#### 5. **Updated Compare Page** (`src/pages/Compare.tsx`)

Orchestrates the entire flow with 4 modes:

**Modes:**
1. `default` - Empty state
2. `discovery-exploration` - Show model discovery
3. `discovery-transition` - Show transition spinner
4. `comparison` - Show full price comparison (resolver)

**Flow Logic:**
```
User searches "iphone"
  ↓
isGenericQuery("iphone") = true
  ↓
compareMode = "discovery-exploration"
Render DiscoveryExploration component
  ↓
User selects "iPhone 15 Pro"
  ↓
compareMode = "discovery-transition"
Render DiscoveryTransition component
  ↓
(auto-complete after 1.5s)
  ↓
Search by ASIN in resolver
compareMode = "comparison"
Render full comparison table
```

## UX Flow Details

### ÉTAPE 1: Exploration (Non-Committal Browsing)

**Triggered By:** Generic query detection

**UI Elements:**
```
┌─────────────────────────────────────┐
│ Browsing iPhone models              │
│ We're exploring Amazon marketplaces │
│ to find available iPhone models...  │
└─────────────────────────────────────┘

┌──────────┐  ┌──────────┐  ┌──────────┐
│ iPhone   │  │ iPhone   │  │ iPhone   │
│ 15       │  │ 15 Pro   │  │ 15 Pro   │
│          │  │          │  │ Max      │
│[Image]   │  │[Image]   │  │[Image]   │
│          │  │          │  │          │
│Gen 0     │  │Gen 0     │  │Gen 0     │
│6.1"      │  │6.1"      │  │6.7"      │
│          │  │          │  │          │
│Compare   │  │Compare   │  │Compare   │
│Prices    │  │Prices    │  │Prices    │
└──────────┘  └──────────┘  └──────────┘
```

**No:**
- ❌ Prices
- ❌ "Add to alert" buttons
- ❌ Delivery promises
- ❌ "No products found" messages

### ÉTAPE 2: Selection & Transition

**When:** User clicks a model card

**Flow:**
1. Show transition spinner (1.5s)
2. Display message: "Checking availability and prices for iPhone 15 Pro..."
3. Auto-complete to resolver

**Why:**
- Acknowledges the selection
- Manages expectations (system is working, not instant)
- Provides context for resolver results

### ÉTAPE 3: Comparison (Resolver)

**When:**  Transition auto-completes

**Shows:**
- Price comparison table
- Delivery status to Malta
- Best deal highlighting
- Related model suggestions
- Alert signup (NOW valid because model is specific)

### ÉTAPE 4: Navigation (Bonus)

**Future Enhancement:**
At the bottom of comparison, show:
```
Explore other iPhone models
[iPhone 15] [iPhone 15 Pro Max] [iPhone 14]
```

Clicking these re-enters discovery with a more specific search context.

## Implementation Status

### ✅ Completed

- [x] Discovery Engine with mock data
- [x] Generic Query Detection
- [x] Exploration Component
- [x] Transition Component
- [x] Compare Page Integration
- [x] State Management (4-mode flow)
- [x] Conservative Model Extraction

### 📋 Mock Data Included

Discovery engine includes mock results for:
- **"iphone"** → iPhone 15, iPhone 15 Pro, iPhone 15 Pro Max
- **"macbook"** → MacBook Air 14", MacBook Pro 16"
- **"airpods"** → AirPods Pro (Gen 2), AirPods Max

Results available across: UK, DE, IT, FR, ES marketplaces

### 🔮 Future Enhancements

1. **Real Web Scraping**
   - Replace mock data with actual Amazon scraping
   - Implement marketplace-specific HTML parsing
   - Handle pagination (stop after first group per spec)

2. **Enhanced Navigation**
   - Model navigation cards below comparison
   - SEO-friendly URLs for model combinations
   - Deep-linking to specific models

3. **Analytics**
   - Track genre→model conversion rates
   - Monitor discovery abandonment
   - Measure resolver effectiveness

4. **Performance**
   - Cache discovery results
   - Pre-fetch next likely queries
   - Optimize component rendering

5. **Marketplace Expansion**
   - Multi-marketplace aggregation UI
   - Regional market insights
   - Product availability heatmaps

## Code Organization

```
src/
├── lib/
│   ├── discoveryEngine.ts          # Discovery logic
│   └── genericQueryDetector.ts     # Query classification
├── components/
│   ├── DiscoveryExploration.tsx    # Exploration UI
│   ├── DiscoveryTransition.tsx     # Transition UI
│   └── [existing components]
└── pages/
    └── Compare.tsx                 # Orchestration (updated)
```

## Testing the Implementation

### Test Cases

**1. Generic Query → Exploration**
```
Input: "iphone"
Expected: Show exploration UI with iPhone models
```

**2. Specific Query → Comparison**
```
Input: "iPhone 15 Pro"
Expected: Skip exploration, show comparison directly
```

**3. ASIN Search → Comparison**
```
Input: "B0CHXDH71C" or Amazon URL
Expected: Skip exploration, show direct ASIN comparison
```

**4. Model Selection → Transition → Resolver**
```
Input: "iphone" → click "iPhone 15 Pro"
Expected: Show transition → auto-complete → show resolver
```

**5. No Results**
```
Input: "xyz123invalid"
Expected: "No models found" message in exploration
```

## Key Design Decisions

### 1. Conservative Model Extraction
- **Only extract explicit models** ("iPhone 15 Pro" ✓, "high-end phone" ✗)
- **Return null for ambiguous data** (better than guessing)
- **No inference** (system doesn't claim knowledge it doesn't have)

### 2. No Alerts on Generic Queries
- Alerts are **only valid for specific products**
- Generic queries would create unusable alert rules
- Alerts appear AFTER user selects a model

### 3. Clear Messaging
- **"Exploring," not "Searching"** (sets right expectations)
- **"Model overview"** (not "Full Product Details")
- **"Availability checked after selection"** (promise of future accuracy)
- **Spinner during transition** (visual confirmation user's action registered)

### 4. No Deep Crawling
- Stop after **first relevant product group**
- Prevent excessive marketplace load
- Faster results, cleaner UX
- Distinction from exhaustive search

## Common Questions

**Q: Why not show prices in exploration?**
A: Prices are realm without verified delivery to Malta. Showing them would be misleading. User selection enables proper resolver verification.

**Q: What if same ASIN appears in multiple marketplaces?**
A: We keep all instances (different prices) but group by model in UI. User sees "iPhone 15 Pro" card once, but discovers it's available in 3 marketplaces.

**Q: How does this handle regional variants?**
A: Discovery treats each marketplace ASIN separately. Resolver is responsible for regional logic.

**Q: Why 1.5 second transition?**
A: Long enough to feel intentional, short enough to not frustrate. Typical API call in real system would take this long anyway.

**Q: Can users go back to exploration?**
A: Yes - search bar is always visible. Users can change query anytime.

## Related Documentation

- [discoveryEngine.ts](../lib/discoveryEngine.ts) - Detailed logic comments
- [genericQueryDetector.ts](../lib/genericQueryDetector.ts) - Query classification rules
- [Compare.tsx](../pages/Compare.tsx) - Flow orchestration
