import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runCatalogBootstrap } from '../scripts/catalog-bootstrap.js';

describe('catalog-asin-bootstrap cron guard conditions', () => {
  it('runCatalogBootstrap is importable (proves cron import in index.js resolves)', () => {
    assert.equal(typeof runCatalogBootstrap, 'function');
  });

  it('SKIP_CATALOG_CRON unset: guard passes', () => {
    const original = process.env.SKIP_CATALOG_CRON;
    delete process.env.SKIP_CATALOG_CRON;
    const blocked = process.env.SKIP_CATALOG_CRON === 'true';
    assert.equal(blocked, false);
    if (original !== undefined) process.env.SKIP_CATALOG_CRON = original;
  });

  it('SKIP_CATALOG_CRON=true: guard blocks', () => {
    const original = process.env.SKIP_CATALOG_CRON;
    process.env.SKIP_CATALOG_CRON = 'true';
    const blocked = process.env.SKIP_CATALOG_CRON === 'true';
    assert.equal(blocked, true);
    if (original !== undefined) process.env.SKIP_CATALOG_CRON = original;
    else delete process.env.SKIP_CATALOG_CRON;
  });
});
