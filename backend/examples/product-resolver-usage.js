/**
 * PRODUCT RESOLVER USAGE EXAMPLES
 *
 * Demonstrates how to use the ProductResolver for checking
 * product availability and pricing for Malta delivery.
 */

import { ProductResolver } from '../src/engines/product-resolver.js';

/**
 * Example 1: Basic Usage
 * Resolve a single product on a single marketplace
 */
async function exampleBasicUsage() {
  const resolver = new ProductResolver({
    cacheEnabled: true,
    timeout: 15000,
  });

  try {
    const result = await resolver.resolve(
      'B0DHF4Z89H',     // iPhone 15 Pro Max ASIN
      'de',              // Amazon Germany
      'MT'               // Delivery to Malta
    );

    console.log('=== Basic Usage Result ===');
    console.log(JSON.stringify(result, null, 2));

    // Check if product is available for Malta
    if (result.availability === 'available') {
      console.log(`✅ Product available!`);
      console.log(`   Price: €${result.total_price_eur} (including shipping)`);
      console.log(`   Delivery: ${result.delivery_days} days`);
      console.log(`   Confidence: ${(result.confidence * 100).toFixed(0)}%`);
    } else {
      console.log(`❌ Product not available: ${result.availability}`);
    }

  } catch (error) {
    console.error('Resolution failed:', error);
  }
}

/**
 * Example 2: Cross-Marketplace Comparison
 * Check the same product across multiple marketplaces
 */
async function exampleCrossMarketplaceComparison() {
  const resolver = new ProductResolver({ cacheEnabled: true });
  const asin = 'B0DHF4Z89H';
  const marketplaces = ['de', 'it', 'fr', 'es', 'co.uk'];

  console.log('\n=== Cross-Marketplace Comparison ===');

  const results = await Promise.all(
    marketplaces.map(mp => resolver.resolve(asin, mp, 'MT').catch(err => ({
      asin,
      marketplace: mp,
      availability: 'error',
      error: err.message,
    })))
  );

  // Filter for available products and sort by total price
  const available = results
    .filter(r => r.availability === 'available')
    .sort((a, b) => (a.total_price_eur || Infinity) - (b.total_price_eur || Infinity));

  console.log(`Found ${available.length} available options:`);
  available.forEach((result, i) => {
    const flag = {
      'de': '🇩🇪',
      'it': '🇮🇹',
      'fr': '🇫🇷',
      'es': '🇪🇸',
      'co.uk': '🇬🇧'
    }[result.marketplace];

    console.log(`${i + 1}. ${flag} ${result.marketplace.toUpperCase()}`);
    console.log(`   Total: €${result.total_price_eur}`);
    console.log(`   Delivery: ${result.delivery_days} days`);
    console.log(`   Confidence: ${(result.confidence * 100).toFixed(0)}%`);
    console.log(`   Source: ${result.source}`);
    console.log('');
  });

  // Show unavailable options
  const unavailable = results.filter(r => r.availability !== 'available');
  if (unavailable.length > 0) {
    console.log(`\n${unavailable.length} unavailable options:`);
    unavailable.forEach(r => {
      console.log(`   ${r.marketplace}: ${r.availability}`);
    });
  }
}

/**
 * Example 3: Batch Processing with Error Handling
 * Process multiple products efficiently with caching
 */
async function exampleBatchProcessing() {
  const resolver = new ProductResolver({
    cacheEnabled: true,
    cacheTTLMinutes: 60,
  });

  const products = [
    { asin: 'B0DHF4Z89H', name: 'iPhone 15 Pro Max' },
    { asin: 'B0D5L3NQJX', name: 'MacBook Pro 16"' },
    { asin: 'B0CHXFT111', name: 'AirPods Pro 2' },
  ];

  const marketplace = 'de';

  console.log('\n=== Batch Processing ===');

  for (const product of products) {
    console.log(`\nChecking: ${product.name}`);

    try {
      const result = await resolver.resolve(product.asin, marketplace, 'MT');

      // Handle different availability statuses
      switch (result.availability) {
        case 'available':
          console.log(`  ✅ Available`);
          console.log(`     Price: €${result.total_price_eur}`);
          console.log(`     Ships in: ${result.delivery_days} days`);
          break;
        case 'restricted':
          console.log(`  ⚠️  Restricted in EU`);
          break;
        case 'no_malta_shipping':
          console.log(`  🚫 Does not ship to Malta`);
          console.log(`     Base price: €${result.base_price_eur} (but no shipping)`);
          break;
        case 'hard_unavailable':
          console.log(`  ❌ Out of stock / Discontinued`);
          break;
        default:
          console.log(`  ❓ Unknown status: ${result.availability}`);
      }

      // Show confidence level
      const confidenceEmoji = result.confidence > 0.7 ? '🟢' :
                             result.confidence > 0.4 ? '🟡' : '🔴';
      console.log(`  ${confidenceEmoji} Confidence: ${(result.confidence * 100).toFixed(0)}%`);

    } catch (error) {
      console.log(`  💥 Error: ${error.message}`);
    }
  }

  // Show cache statistics
  const stats = resolver.getCacheStats();
  console.log(`\n📊 Cache Stats: ${stats.valid} valid, ${stats.expired} expired`);
}

/**
 * Example 4: Conservative Purchasing Decision
 * Only recommend products with high confidence
 */
async function exampleConservativePurchasing() {
  const resolver = new ProductResolver({ cacheEnabled: true });
  const asin = 'B0DHF4Z89H';

  console.log('\n=== Conservative Purchasing Decision ===');

  // Check multiple marketplaces
  const marketplaces = ['de', 'it', 'fr'];
  const results = await Promise.all(
    marketplaces.map(mp => resolver.resolve(asin, mp, 'MT'))
  );

  // Find the best option with high confidence
  const goodOptions = results.filter(r =>
    r.availability === 'available' &&
    r.confidence >= 0.7 &&
    r.source !== 'fallback'
  );

  if (goodOptions.length === 0) {
    console.log('⚠️  No high-confidence options found');
    console.log('   Consider waiting for better data or checking other marketplaces');
    return;
  }

  // Sort by total price
  const best = goodOptions.sort((a, b) =>
    a.total_price_eur - b.total_price_eur
  )[0];

  console.log('✅ Recommended Purchase:');
  console.log(`   Marketplace: ${best.marketplace.toUpperCase()}`);
  console.log(`   Total Price: €${best.total_price_eur}`);
  console.log(`   Delivery: ${best.delivery_days} days`);
  console.log(`   Confidence: ${(best.confidence * 100).toFixed(0)}%`);
  console.log(`   Last Checked: ${new Date(best.last_checked).toLocaleString()}`);

  // Show alternatives
  const alternatives = goodOptions.slice(1);
  if (alternatives.length > 0) {
    console.log('\n📋 Alternatives:');
    alternatives.forEach(alt => {
      const diff = alt.total_price_eur - best.total_price_eur;
      console.log(`   ${alt.marketplace.toUpperCase()}: €${alt.total_price_eur} (+€${diff.toFixed(2)})`);
    });
  }
}

/**
 * Example 5: Cache Management
 * Demonstrate cache operations
 */
async function exampleCacheManagement() {
  const resolver = new ProductResolver({ cacheEnabled: true });

  console.log('\n=== Cache Management ===');

  // Populate cache
  console.log('Populating cache...');
  await resolver.resolve('B0DHF4Z89H', 'de', 'MT');
  await resolver.resolve('B0DHF4Z89H', 'it', 'MT');
  await resolver.resolve('B0D5L3NQJX', 'de', 'MT');

  let stats = resolver.getCacheStats();
  console.log(`Cache entries: ${stats.total} (valid: ${stats.valid})`);

  // Second call should use cache
  console.log('\nFetching same product (should use cache)...');
  const start = Date.now();
  await resolver.resolve('B0DHF4Z89H', 'de', 'MT');
  const duration = Date.now() - start;
  console.log(`Duration: ${duration}ms (cache hit is typically <10ms)`);

  // Clear specific entry
  console.log('\nClearing specific cache entry...');
  resolver.clearCache('B0DHF4Z89H', 'de');
  stats = resolver.getCacheStats();
  console.log(`Cache entries: ${stats.total}`);

  // Clear all entries for an ASIN
  console.log('\nClearing all entries for ASIN...');
  resolver.clearCache('B0DHF4Z89H');
  stats = resolver.getCacheStats();
  console.log(`Cache entries: ${stats.total}`);

  // Clear all
  console.log('\nClearing entire cache...');
  resolver.clearCache();
  stats = resolver.getCacheStats();
  console.log(`Cache entries: ${stats.total}`);
}

/**
 * Example 6: Error Handling and Fallbacks
 * Handle various error scenarios gracefully
 */
async function exampleErrorHandling() {
  const resolver = new ProductResolver({ cacheEnabled: false });

  console.log('\n=== Error Handling & Fallbacks ===');

  // Invalid ASIN
  console.log('\n1. Invalid ASIN:');
  const invalidResult = await resolver.resolve('', 'de', 'MT');
  console.log(`   Status: ${invalidResult.availability}`);
  console.log(`   Source: ${invalidResult.source}`);
  console.log(`   Confidence: ${invalidResult.confidence}`);

  // Invalid marketplace
  console.log('\n2. Invalid marketplace:');
  const badMarketResult = await resolver.resolve('B0DHF4Z89H', 'invalid', 'MT');
  console.log(`   Status: ${badMarketResult.availability}`);
  console.log(`   Source: ${badMarketResult.source}`);

  // These would require actual network calls to test:
  console.log('\n3. Network errors (simulated):');
  console.log('   - Returns fallback result with low confidence');
  console.log('   - availability: "restricted"');
  console.log('   - source: "fallback"');
  console.log('   - confidence: < 0.7');

  console.log('\n4. Validation failures:');
  console.log('   - Returns hard_unavailable (conservative)');
  console.log('   - All prices set to null');
  console.log('   - Logs error for debugging');
}

/**
 * Example 7: Discovery Candidates -> Resolver
 * Resolve exact candidate pairs before display.
 */
async function exampleDiscoveryCandidateHandoff() {
  const resolver = new ProductResolver({ cacheEnabled: true });

  console.log('\n=== Discovery Candidate Handoff ===');

  const candidates = [
    { asin: 'B0DHF4Z89H', marketplace: 'de' },
    { asin: 'B0DHF4Z89H', marketplace: 'co.uk' },
    { asin: 'B0CHXFT2Z8', marketplace: 'it' },
  ];

  const resolved = await resolver.resolveCandidates(candidates, 'MT');
  console.log(`Resolved ${resolved.length} candidate pair(s):`);
  resolved.forEach((result) => {
    console.log(
      `  ${result.asin} @ ${result.marketplace}: ${result.availability} (source: ${result.source})`
    );
  });
}

/**
 * Run all examples
 */
async function runAllExamples() {
  console.log('╔════════════════════════════════════════════════════════════╗');
  console.log('║           PRODUCT RESOLVER USAGE EXAMPLES                  ║');
  console.log('║                                                            ║');
  console.log('║  Demonstrates resolving product availability and pricing   ║');
  console.log('║  for Malta delivery across Amazon EU marketplaces          ║');
  console.log('╚════════════════════════════════════════════════════════════╝');

  // Note: These examples use mock data. In production, they would
  // make actual HTTP requests to Amazon.

  // await exampleBasicUsage();
  // await exampleCrossMarketplaceComparison();
  // await exampleBatchProcessing();
  // await exampleConservativePurchasing();
  // await exampleCacheManagement();
  // await exampleErrorHandling();
  // await exampleDiscoveryCandidateHandoff();

  console.log('\n✨ Examples complete!');
  console.log('   Uncomment the example functions above to run them.');
}

// Export for use in other modules
export {
  exampleBasicUsage,
  exampleCrossMarketplaceComparison,
  exampleBatchProcessing,
  exampleConservativePurchasing,
  exampleCacheManagement,
  exampleErrorHandling,
  exampleDiscoveryCandidateHandoff,
  runAllExamples,
};

// Run if executed directly
if (import.meta.url === `file://${process.argv[1]}`) {
  runAllExamples();
}
