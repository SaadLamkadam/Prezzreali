/**
 * Affiliate config — fail-fast safety contract.
 *
 * The whole point of this module is to make sure production refuses to
 * boot with missing tags, so:
 *   - we don't silently use a leaked default,
 *   - we don't silently earn nothing (broken funnel) without anyone noticing.
 *
 * Re-imports the module via dynamic import + cache reset because module
 * load is the unit of work being tested (`loadAffiliateTags` runs once
 * at import time).
 */

import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

const MODULE_PATH = '../config/affiliate.js';

const originalEnv = { ...process.env };

function clearAffiliateEnv() {
  for (const mp of ['DE', 'IT', 'FR', 'ES']) {
    delete process.env[`AMAZON_AFFILIATE_TAG_${mp}`];
  }
}

beforeEach(() => {
  clearAffiliateEnv();
});

afterEach(() => {
  // Restore everything we touched.
  process.env = { ...originalEnv };
});

async function freshImport() {
  // Cache-bust query string so each test gets a clean module load. Node's
  // ESM loader treats different specifiers as different modules.
  const m = await import(`${MODULE_PATH}?t=${Date.now()}_${Math.random()}`);
  return m;
}

describe('affiliate config — production fail-fast', () => {
  it('throws at module load when production has no tags set', async () => {
    process.env.NODE_ENV = 'production';
    await assert.rejects(freshImport(), /Refusing to start/);
  });

  it('throws when production has only some tags set', async () => {
    process.env.NODE_ENV = 'production';
    process.env.AMAZON_AFFILIATE_TAG_DE = 'real-tag-de';
    process.env.AMAZON_AFFILIATE_TAG_IT = 'real-tag-it';
    // FR and ES missing — should still throw.
    await assert.rejects(freshImport(), /AMAZON_AFFILIATE_TAG_FR.*AMAZON_AFFILIATE_TAG_ES|AMAZON_AFFILIATE_TAG_ES.*AMAZON_AFFILIATE_TAG_FR/);
  });

  it('throws when production has empty-string tags (treats as missing)', async () => {
    process.env.NODE_ENV = 'production';
    process.env.AMAZON_AFFILIATE_TAG_DE = '';
    process.env.AMAZON_AFFILIATE_TAG_IT = 'real-tag-it';
    process.env.AMAZON_AFFILIATE_TAG_FR = 'real-tag-fr';
    process.env.AMAZON_AFFILIATE_TAG_ES = 'real-tag-es';
    await assert.rejects(freshImport(), /AMAZON_AFFILIATE_TAG_DE/);
  });

  it('loads cleanly when production has all 4 tags set', async () => {
    process.env.NODE_ENV = 'production';
    process.env.AMAZON_AFFILIATE_TAG_DE = 'tag-de';
    process.env.AMAZON_AFFILIATE_TAG_IT = 'tag-it';
    process.env.AMAZON_AFFILIATE_TAG_FR = 'tag-fr';
    process.env.AMAZON_AFFILIATE_TAG_ES = 'tag-es';
    const m = await freshImport();
    assert.equal(m.AFFILIATE_TAGS.DE, 'tag-de');
    assert.equal(m.AFFILIATE_TAGS.IT, 'tag-it');
    assert.equal(m.AFFILIATE_TAGS.FR, 'tag-fr');
    assert.equal(m.AFFILIATE_TAGS.ES, 'tag-es');
  });

  it('trims whitespace on env values', async () => {
    process.env.NODE_ENV = 'production';
    process.env.AMAZON_AFFILIATE_TAG_DE = '  tag-de  ';
    process.env.AMAZON_AFFILIATE_TAG_IT = 'tag-it';
    process.env.AMAZON_AFFILIATE_TAG_FR = 'tag-fr';
    process.env.AMAZON_AFFILIATE_TAG_ES = 'tag-es';
    const m = await freshImport();
    assert.equal(m.AFFILIATE_TAGS.DE, 'tag-de');
  });
});

describe('affiliate config — development fallback', () => {
  it('uses a labelled placeholder in development with no tags set', async () => {
    process.env.NODE_ENV = 'development';
    const m = await freshImport();
    for (const mp of ['DE', 'IT', 'FR', 'ES']) {
      // The placeholder must NOT look like a real Amazon Associates tag.
      // Anyone deploying with this string still doesn't earn for someone else.
      assert.match(m.AFFILIATE_TAGS[mp], /placeholder/i);
    }
  });

  it('mixes env tags and placeholder for partially-configured dev', async () => {
    process.env.NODE_ENV = 'development';
    process.env.AMAZON_AFFILIATE_TAG_DE = 'my-dev-de';
    const m = await freshImport();
    assert.equal(m.AFFILIATE_TAGS.DE, 'my-dev-de');
    assert.match(m.AFFILIATE_TAGS.IT, /placeholder/i);
    assert.match(m.AFFILIATE_TAGS.FR, /placeholder/i);
    assert.match(m.AFFILIATE_TAGS.ES, /placeholder/i);
  });

  it('treats undefined NODE_ENV as non-production (dev fallback)', async () => {
    delete process.env.NODE_ENV;
    const m = await freshImport();
    assert.match(m.AFFILIATE_TAGS.DE, /placeholder/i);
  });
});

describe('affiliate config — getAffiliateTag', () => {
  it('returns the tag for a known marketplace', async () => {
    process.env.NODE_ENV = 'development';
    process.env.AMAZON_AFFILIATE_TAG_DE = 'tag-de';
    const m = await freshImport();
    assert.equal(m.getAffiliateTag('DE'), 'tag-de');
  });

  it('returns null for an unknown marketplace', async () => {
    process.env.NODE_ENV = 'development';
    const m = await freshImport();
    assert.equal(m.getAffiliateTag('JP'), null);
  });
});
