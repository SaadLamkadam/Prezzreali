import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertMaltaEgressReady,
  getGotScrapingProxyOptions,
  getMaltaEgressConfig,
} from './maltaEgress.js';

describe('Malta egress config', () => {
  it('requires a Malta proxy for production scraping', () => {
    assert.throws(
      () => assertMaltaEgressReady({ NODE_ENV: 'production' }),
      /MALTA_EGRESS_PROXY_URL/
    );
  });

  it('allows production scraping with a configured proxy', () => {
    const cfg = assertMaltaEgressReady({
      NODE_ENV: 'production',
      MALTA_EGRESS_PROXY_URL: 'http://user:pass@mt-proxy.example:8080',
    });
    assert.equal(cfg.hasProxy, true);
    assert.equal(cfg.enforced, true);
  });

  it('passes the proxyUrl option to got-scraping', () => {
    assert.deepEqual(
      getGotScrapingProxyOptions({
        NODE_ENV: 'production',
        MALTA_EGRESS_PROXY_URL: 'http://mt-proxy.example:8080',
      }),
      { proxyUrl: 'http://mt-proxy.example:8080' }
    );
  });

  it('allows explicit production override for emergency non-Malta egress', () => {
    const cfg = assertMaltaEgressReady({
      NODE_ENV: 'production',
      ALLOW_NON_MALTA_EGRESS: 'true',
    });
    assert.equal(cfg.allowNonMaltaEgress, true);
    assert.equal(cfg.hasProxy, false);
  });

  it('returns no proxy options when ALLOW_NON_MALTA_EGRESS=true even if TS_AUTHKEY is set', () => {
    // TS_AUTHKEY causes proxyUrl to be inferred as 127.0.0.1:1055, but the
    // flag must still win so scraping uses Railway default network.
    assert.deepEqual(
      getGotScrapingProxyOptions({
        NODE_ENV: 'production',
        ALLOW_NON_MALTA_EGRESS: 'true',
        TS_AUTHKEY: 'tskey-auth-fake',
      }),
      {}
    );
  });

  it('does not enforce egress when scrapers are disabled', () => {
    const cfg = getMaltaEgressConfig({
      NODE_ENV: 'production',
      ENABLE_SCRAPER: 'false',
    });
    assert.equal(cfg.scraperDisabled, true);
    assert.equal(cfg.enforced, false);
  });

  it('blocks runtime Amazon requests when scrapers are disabled', () => {
    assert.throws(
      () => getGotScrapingProxyOptions({
        NODE_ENV: 'production',
        ENABLE_SCRAPER: 'false',
      }),
      /Amazon scraper is disabled/
    );
  });
});
