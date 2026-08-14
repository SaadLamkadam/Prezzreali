const PROD = 'production';

export const MALTA_EGRESS_PROXY_URL = process.env.MALTA_EGRESS_PROXY_URL || '';
export const ALLOW_NON_MALTA_EGRESS = process.env.ALLOW_NON_MALTA_EGRESS === 'true';
export const SCRAPER_DISABLED = process.env.SCRAPER_ENABLED === 'false' || process.env.ENABLE_SCRAPER === 'false';

function isScraperDisabled(env) {
  if (env.SCRAPER_ENABLED !== undefined) {
    return String(env.SCRAPER_ENABLED).toLowerCase() === 'false';
  }
  return env.ENABLE_SCRAPER === 'false';
}

// start.sh boots Tailscale with --outbound-http-proxy-listen=127.0.0.1:1055
// when TS_AUTHKEY is present. If the operator never set MALTA_EGRESS_PROXY_URL
// explicitly we can infer it from the authkey, avoiding a silent no-proxy state.
const TAILSCALE_HTTP_PROXY = 'http://127.0.0.1:1055';

export function getMaltaEgressConfig(env = process.env) {
  const proxyUrl = env.MALTA_EGRESS_PROXY_URL || (env.TS_AUTHKEY ? TAILSCALE_HTTP_PROXY : '');
  const allowNonMaltaEgress = env.ALLOW_NON_MALTA_EGRESS === 'true';
  const scraperDisabled = isScraperDisabled(env);
  const production = env.NODE_ENV === PROD;

  return {
    proxyUrl,
    hasProxy: proxyUrl.length > 0,
    allowNonMaltaEgress,
    scraperDisabled,
    production,
    enforced: production && !scraperDisabled && !allowNonMaltaEgress,
  };
}

export function assertMaltaEgressReady(env = process.env) {
  const cfg = getMaltaEgressConfig(env);
  if (cfg.enforced && !cfg.hasProxy) {
    throw new Error(
      'Production scraping requires MALTA_EGRESS_PROXY_URL. Set a Malta egress proxy, set SCRAPER_ENABLED=false, or explicitly set ALLOW_NON_MALTA_EGRESS=true.'
    );
  }
  return cfg;
}

export function getGotScrapingProxyOptions(env = process.env) {
  const cfg = assertMaltaEgressReady(env);
  if (cfg.scraperDisabled) {
    const err = new Error('Amazon scraper is disabled by SCRAPER_ENABLED=false');
    err.code = 'SCRAPER_DISABLED';
    throw err;
  }
  // When non-Malta egress is explicitly allowed, bypass the proxy entirely so
  // scraping uses Railway's default network instead of the Tailscale exit-node.
  // TS_AUTHKEY being set still populates proxyUrl, so we must check the flag
  // before deciding whether to pass it to got-scraping.
  if (cfg.allowNonMaltaEgress) return {};
  return cfg.hasProxy ? { proxyUrl: cfg.proxyUrl } : {};
}
