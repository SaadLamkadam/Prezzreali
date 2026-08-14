#!/usr/bin/env node
/**
 * Manual catalog crawler trigger script
 * Usage: node scripts/triggerCrawl.js [marketplace] [searchMisses]
 *   marketplace: DE|IT|FR|ES (optional, default: all)
 *   searchMisses: true|false (optional, default: false)
 */

import { buildCatalog, buildCatalogFromSearchMisses } from '../src/workers/catalogCrawler.js';
import { connectDatabase } from '../src/db/connection.js';
import { logger } from '../src/utils/logger.js';

const marketplace = process.argv[2];
const searchMisses = process.argv[3] === 'true';

async function main() {
  try {
    await connectDatabase();

    if (searchMisses) {
      logger.info('Starting search-misses catalog discovery...');
      const result = await buildCatalogFromSearchMisses({ topN: 25 });
      logger.info(result, 'Search-misses catalog discovery complete');
    } else {
      logger.info(`Starting catalog discovery${marketplace ? ` for ${marketplace}` : ''}...`);
      const result = await buildCatalog({ onlyMarketplace: marketplace || null });
      logger.info(result, 'Catalog discovery complete');
    }

    process.exit(0);
  } catch (err) {
    logger.error(err, 'Crawl failed');
    process.exit(1);
  }
}

main();
