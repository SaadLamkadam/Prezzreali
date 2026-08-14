/**
 * CategoryTreeCrawler — discovers Amazon subcategory seed URLs by walking
 * the department sidebar, so buildCatalog() doesn't need a static brand list.
 *
 * Flow:
 *   refreshCategorySeeds() → crawlCategoryTree() per root → extractSubcategoryLinks()
 *   → upserts into catalog_category_seeds collection
 *   buildCatalog() calls loadCategorySeeds() to merge dynamic + static seeds.
 */

import * as cheerio from 'cheerio';
import { getMaltaClient } from './amazonSession.js';
import { logger } from '../utils/logger.js';
import { humanSleep } from '../utils/timing.js';
import { getDatabase } from '../db/connection.js';

const MARKETPLACE_DOMAINS = {
  DE: 'www.amazon.de',
  IT: 'www.amazon.it',
  FR: 'www.amazon.fr',
  ES: 'www.amazon.es',
};

// Amazon department entry points — one per major category.
// These are the ONLY hardcoded URLs. Everything below is discovered.
// V1: no Malta filter — show all EU listings, user clicks through for delivery.
export const DEPARTMENT_ROOTS = {
  DE: [
    '/s?i=electronics',
    '/s?i=computers',
    '/s?i=videogames',
    '/s?i=kitchen',
    '/s?i=beauty',
    '/s?i=sports',
    '/s?i=toys',
    '/s?i=clothing',
    '/s?i=shoes',
    '/s?i=baby',
    '/s?i=pet-supplies',
    '/s?i=watches',
    '/s?i=office-products',
    '/s?i=health',
    '/s?i=large-appliances',
    '/s?i=musical-instruments',
    '/s?i=automotive',
    '/s?i=garden',
    '/s?i=photo',
  ],
  IT: [
    '/s?i=electronics',
    '/s?i=computers',
    '/s?i=videogames',
    '/s?i=kitchen',
    '/s?i=beauty',
    '/s?i=sports',
    '/s?i=toys',
    '/s?i=clothing',
    '/s?i=shoes',
    '/s?i=baby',
    '/s?i=pet-supplies',
    '/s?i=watches',
    '/s?i=health',
    '/s?i=large-appliances',
    '/s?i=garden',
  ],
  FR: [
    '/s?i=electronics',
    '/s?i=computers',
    '/s?i=videogames',
    '/s?i=kitchen',
    '/s?i=beauty',
    '/s?i=sports',
    '/s?i=toys',
    '/s?i=clothing',
    '/s?i=baby',
    '/s?i=health',
    '/s?i=large-appliances',
    '/s?i=garden',
  ],
  ES: [
    '/s?i=electronics',
    '/s?i=computers',
    '/s?i=videogames',
    '/s?i=kitchen',
    '/s?i=beauty',
    '/s?i=sports',
    '/s?i=toys',
    '/s?i=clothing',
    '/s?i=baby',
    '/s?i=health',
    '/s?i=large-appliances',
    '/s?i=garden',
  ],
};

const MAX_DEPTH = parseInt(process.env.CATEGORY_TREE_MAX_DEPTH || '2', 10);
const MAX_SUBCATEGORIES_PER_ROOT = parseInt(process.env.CATEGORY_TREE_MAX_SUBCATS || '30', 10);

export function extractSubcategoryLinks($) {
  const links = new Set();

  $('span.a-list-item a.a-link-normal').each((_, el) => {
    const href = $(el).attr('href') || '';
    if (
      (href.includes('rh=') || href.includes('bbn=')) &&
      href.startsWith('/') &&
      !href.includes('/dp/') &&
      !href.includes('/gp/') &&
      !href.includes('field-keywords')
    ) {
      const path = href.includes('p_85:430580031')
        ? href
        : href.includes('rh=')
          ? href.replace('rh=', 'rh=p_85%3A430580031%2C')
          : `${href}&rh=p_85%3A430580031`;
      links.add(path.split('#')[0]);
    }
  });

  $('ul.a-unordered-list li a').each((_, el) => {
    const href = $(el).attr('href') || '';
    if (
      href.startsWith('/s?') &&
      href.includes('rh=') &&
      !href.includes('/dp/') &&
      links.size < MAX_SUBCATEGORIES_PER_ROOT
    ) {
      links.add(href.split('#')[0]);
    }
  });

  return [...links].slice(0, MAX_SUBCATEGORIES_PER_ROOT);
}

export async function crawlCategoryTree(marketplace, rootPath, getMaltaClientFn = getMaltaClient, depth = 1) {
  const domain = MARKETPLACE_DOMAINS[marketplace];
  const url = `https://${domain}${rootPath}`;

  let data;
  try {
    const { client } = await getMaltaClientFn(marketplace);
    const res = await client.get(url, { validateStatus: () => true });
    if (res.status !== 200) {
      logger.warn({ marketplace, url, status: res.status }, 'Category tree fetch failed');
      return [];
    }
    data = res.data;
  } catch (err) {
    logger.warn({ marketplace, url, err: err.message }, 'Category tree fetch error');
    return [];
  }

  const $ = cheerio.load(data);
  const subcategoryPaths = extractSubcategoryLinks($);

  logger.debug(
    { marketplace, rootPath, subcategoriesFound: subcategoryPaths.length, depth },
    'Category tree level crawled'
  );

  if (depth >= MAX_DEPTH || subcategoryPaths.length === 0) {
    return subcategoryPaths;
  }

  const deeper = new Set(subcategoryPaths);
  const RECURSE_BATCH = 3;

  for (let i = 0; i < subcategoryPaths.length && deeper.size < MAX_SUBCATEGORIES_PER_ROOT * 3; i += RECURSE_BATCH) {
    const batch = subcategoryPaths.slice(i, i + RECURSE_BATCH);
    const results = await Promise.allSettled(
      batch.map(p => crawlCategoryTree(marketplace, p, getMaltaClientFn, depth + 1))
    );
    for (const r of results) {
      if (r.status === 'fulfilled') r.value.forEach(p => deeper.add(p));
    }
    await humanSleep(1000 + Math.random() * 500);
  }

  return [...deeper].slice(0, MAX_SUBCATEGORIES_PER_ROOT * 3);
}

export async function refreshCategorySeeds({
  getMaltaClient: getMaltaClientFn = getMaltaClient,
  getDatabase: getDatabaseFn = getDatabase,
} = {}) {
  const totalRoots = Object.values(DEPARTMENT_ROOTS).reduce((s, r) => s + r.length, 0);
  logger.info({ totalRoots, marketplaces: Object.keys(DEPARTMENT_ROOTS) }, 'Category seed refresh started');
  const db = getDatabaseFn();
  const col = db.collection('catalog_category_seeds');
  const results = {};

  for (const [marketplace, roots] of Object.entries(DEPARTMENT_ROOTS)) {
    let discovered = 0;
    let persisted = 0;

    for (const root of roots) {
      await humanSleep(800 + Math.random() * 400);
      logger.info({ marketplace, root }, 'Crawling category root');
      const subcats = await crawlCategoryTree(marketplace, root, getMaltaClientFn);
      discovered += subcats.length;

      for (const path of subcats) {
        const id = `${marketplace}:${path}`;
        const res = await col.updateOne(
          { _id: id },
          {
            $set: { marketplace, path, discoveredAt: new Date() },
            $setOnInsert: { firstSeenAt: new Date(), crawlCount: 0 },
          },
          { upsert: true }
        );
        if (res.upsertedCount > 0) persisted++;
      }
    }

    results[marketplace] = { discovered, persisted };
    logger.info({ marketplace, discovered, persisted }, 'Category seeds refreshed');
  }

  return results;
}

export async function loadCategorySeeds(marketplace, getDatabaseFn = getDatabase) {
  const db = getDatabaseFn();
  const docs = await db
    .collection('catalog_category_seeds')
    .find({ marketplace })
    .sort({ crawlCount: 1, discoveredAt: -1 })
    .limit(parseInt(process.env.CATEGORY_SEED_LOAD_LIMIT || '200', 10))
    .toArray();
  return docs.map(d => d.path);
}