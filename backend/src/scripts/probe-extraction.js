/**
 * Diagnostic: fetch a single Amazon product page and dump every price
 * candidate the extractor could pick. Used to debug why
 * `extractPrice` chooses the wrong figure on a specific ASIN.
 *
 * Usage:  node src/scripts/probe-extraction.js <ASIN> <MARKETPLACE>
 *   e.g.  node src/scripts/probe-extraction.js B0BDJ6QBTL IT
 */
import 'dotenv/config';
import * as cheerio from 'cheerio';
import { getMaltaClient } from '../services/amazonSession.js';

const MARKETPLACE_DOMAINS = {
  DE: 'www.amazon.de',
  IT: 'www.amazon.it',
  FR: 'www.amazon.fr',
  ES: 'www.amazon.es',
};

async function main() {
  const asin = process.argv[2];
  const marketplace = process.argv[3];
  if (!asin || !marketplace) {
    console.error('usage: probe-extraction.js <ASIN> <DE|IT|FR|ES>');
    process.exit(2);
  }
  const host = MARKETPLACE_DOMAINS[marketplace];
  if (!host) {
    console.error('unknown marketplace');
    process.exit(2);
  }
  const { client } = await getMaltaClient(marketplace);
  const url = `https://${host}/dp/${asin}`;
  console.log('GET', url);
  const res = await client.get(url, { validateStatus: () => true });
  console.log('status:', res.status, 'len:', String(res.data || '').length);
  const $ = cheerio.load(res.data);
  console.log('title:', ($('#productTitle').text() || '').trim().slice(0, 120));

  // Dump every .a-price element with its parent class chain so we can see
  // which one our extractor is grabbing.
  const els = $('span.a-price').toArray();
  console.log(`\nfound ${els.length} .a-price elements\n`);
  for (let i = 0; i < els.length; i++) {
    const $el = $(els[i]);
    const offscreen = $el.find('.a-offscreen').first().text().trim();
    const visible = $el.text().replace(offscreen, '').trim().slice(0, 40);
    const ownClass = $el.attr('class') || '';
    const ariaHidden = $el.attr('aria-hidden') || '';
    let parentTrail = [];
    let p = $el.parent();
    for (let d = 0; d < 5 && p.length; d++) {
      const id = p.attr('id') || '';
      const cls = p.attr('class') || '';
      parentTrail.push(`${p[0].tagName}${id ? '#' + id : ''}${cls ? '.' + cls.split(/\s+/).slice(0, 3).join('.') : ''}`);
      p = p.parent();
    }
    console.log(`#${i}  offscreen="${offscreen}"  visible="${visible}"  own.class=[${ownClass}]  aria-hidden="${ariaHidden}"`);
    console.log(`     ancestors: ${parentTrail.join(' < ')}`);
  }

  // Also dump the corePrice container if present
  const core = $('#corePriceDisplay_desktop_feature_div, #corePrice_feature_div, #apex_desktop, .priceToPay').first();
  if (core.length) {
    console.log('\ncore price feature div found. Inner HTML excerpt:');
    console.log(core.html().slice(0, 1500));
  } else {
    console.log('\nNO core price feature div on this page');
  }

  process.exit(0);
}

main().catch((err) => {
  console.error('probe failed:', err?.message || err);
  process.exit(1);
});
