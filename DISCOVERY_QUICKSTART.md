# Discovery Search Engine - Quick Start Guide

## What This Does

When a user searches for a **generic product** (like "iPhone", "MacBook", "AirPods"), instead of showing an empty comparison table, the system now:

1. **Discovers** available models across 4 European Amazon marketplaces
2. **Displays** models as simple cards (no prices, no false promises)
3. **Lets user select** a specific model they're interested in
4. **Transitions** with a friendly loading state
5. **Shows** the full price comparison for that specific model

## Quick Start

### For Testing

1. **Navigate to Compare page:** `/compare`

2. **Test Generic Query:**
   ```
   Search: "iphone"
   Expected: Exploration view with iPhone models
   ```

3. **Test Specific Query:**
   ```
   Search: "iPhone 15 Pro"
   Expected: Direct comparison table
   ```

4. **Test ASIN:**
   ```
   Search: "B0CHXDH71C"
   Expected: Direct comparison for that ASIN
   ```

### Available Test Queries

Currently working with mock data:
- `iphone` → Shows iPhone 15, 15 Pro, 15 Pro Max
- `macbook` → Shows MacBook Air, MacBook Pro
- `airpods` → Shows AirPods Pro Gen 2, AirPods Max

### Flow Visualization

```
Generic Query
    ↓
    ├─→ EXPLORATION: Show models
    │    ├─→ User selects model
    │         ↓
    │    ├─→ TRANSITION: Loading state (1.5s)
    │         ↓
    │    └─→ COMPARISON: Show resolver
    │
    └─→ Return: Show as specific query
         ↓
         └─→ COMPARISON: Show resolver directly
```

## Code Usage

### Import & Use Discovery Engine

```typescript
import { discoverProducts, getUniqueProductModels } from '@/lib/discoveryEngine';

// Discover products
const result = await discoverProducts('iphone');

// Get unique models only
const unique = getUniqueProductModels(result.candidates);

// Group by model
const grouped = groupCandidatesByModel(result.candidates);
```

### Detect Generic Queries

```typescript
import { isGenericQuery, extractBrand } from '@/lib/genericQueryDetector';

const detection = isGenericQuery('iphone');
// { isGeneric: true, brand: 'Iphone', reason: '...' }

const brand = extractBrand('iphone');
// 'Iphone'
```

### Use Components

**Exploration Component:**
```tsx
<DiscoveryExploration
  query={query}
  brand={brandName}
  onModelSelect={handleModelSelect}
/>
```

**Transition Component:**
```tsx
<DiscoveryTransition
  model="iPhone 15 Pro"
  onComplete={() => setCompareMode('comparison')}
/>
```

## Component Architecture

### DiscoveryExploration.tsx
- Loads candidates from discovery engine
- Shows model cards with specs
- Handles errors and loading states
- No prices, no alerts, no delivery promises

### DiscoveryTransition.tsx
- Simple spinner + message
- Auto-completes to resolver
- Provides visual feedback for user selection

### Compare.tsx (Updated)
- 4-mode orchestration:
  - `default`: Empty
  - `discovery-exploration`: Show models
  - `discovery-transition`: Show spinner
  - `comparison`: Show resolver
- Handles mode transitions based on query type

## Discovery Engine Data

Mock data structure:
```typescript
{
  "iphone": {
    "DE": [
      {
        asin: "B0CHXDH71C",
        marketplace: "DE",
        title: "Apple iPhone 15 Pro Max (256GB) - Black Titanium",
        image_url: "https://...",
        detected_model: "iPhone 15 Pro Max",
        detected_generation: null,
        detected_screen_size: 6.7,
        source: "search"
      },
      // ... more variants
    ],
    "IT": [ /* ... */ ],
    // ... other marketplaces
  }
}
```

## Model Extraction Rules

### What Gets Extracted
- **✓ Explicit models:** "iPhone 15 Pro", "MacBook Air", "Galaxy S24"
- **✓ Generations:** "Gen 2", "2024"
- **✓ Screen sizes:** "14-inch", "6.7\"", "27 inches"

### What Doesn't Get Extracted (Conservative)
- **✗ Ambiguous terms:** "pro", "max" (could be many things)
- **✗ Inferred specs:** Guesses about storage, color
- **✗ Relative terms:** "best", "compact", "professional"
- **✗ Accessory bundles:** Returns null

Returns `null` when uncertain = **honest about limitations**

## Future Enhancements

### Phase 2: Real Scraping
- Replace mock data with actual Amazon scraping
- Parse real marketplace HTML
- Implement per-marketplace parsing rules

### Phase 3: Smart Navigation
- "Explore other models" cards below comparison
- Model combination SEO URLs
- Breadcrumb navigation

### Phase 4: Analytics
- Track exploration→comparison conversion
- Monitor query patterns
- Identify missing brands

## Troubleshooting

**Q: Exploration shows no models**
A: Query doesn't match mock data. Try: "iphone", "macbook", "airpods"

**Q: Specific query still shows exploration**
A: Check `isGenericQuery()` logic in `genericQueryDetector.ts`

**Q: No transition spinner**
A: Check `compareMode === 'discovery-transition'` condition

**Q: Comparison doesn't load after selection**
A: Verify ASIN search works in resolver

## Files Modified

- ✨ `src/lib/discoveryEngine.ts` - NEW
- ✨ `src/lib/genericQueryDetector.ts` - NEW
- ✨ `src/components/DiscoveryExploration.tsx` - NEW
- ✨ `src/components/DiscoveryTransition.tsx` - NEW
- 📝 `src/pages/Compare.tsx` - UPDATED

## Testing Checklist

- [ ] Generic query shows exploration
- [ ] Specific query shows comparison
- [ ] ASIN search shows comparison
- [ ] Model selection triggers transition
- [ ] Transition auto-completes
- [ ] Resolver loads after transition
- [ ] Error handling works
- [ ] Loading states show
- [ ] Search bar always visible
- [ ] Can search again during any mode

## Key Constraints (Non-Negotiable)

1. **Never assert availability** in exploration
2. **Never show prices** in exploration
3. **Never use affiliate links** in discovery
4. **Never infer delivery to Malta** before selection
5. **Never show results that weren't explicitly found**
6. **Always explain** what system is doing
7. **Always let user select** before claiming accuracy

## Performance Notes

- Discovery: ~500ms (mocked, real: depends on scraping)
- Transition: 1500ms (fixed delay for UX smoothness)
- Resolver: instant if ASIN found, else search

Mock data includes ~12 products across 4 marketplaces × 3 brands

## Browser Support

Works in all modern browsers:
- Chrome/Edge 90+
- Firefox 88+
- Safari 14+

Component uses standard React 18+ hooks, no special requirements.
