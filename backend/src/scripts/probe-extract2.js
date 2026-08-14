// Run the LIVE extractPrice against a fetched page so we know exactly
// what it returns vs what the page contains.
import 'dotenv/config';
import * as cheerio from 'cheerio';
import { getMaltaClient } from '../services/amazonSession.js';
import { extractPrice } from '../services/productHydrator.js';

const HOSTS = { DE: 'www.amazon.de', IT: 'www.amazon.it', FR: 'www.amazon.fr', ES: 'www.amazon.es' };

async function main() {
  const [, , asin, mp] = process.argv;
  if (!asin || !mp) { console.error('usage: probe-extract2.js ASIN MP'); process.exit(2); }
  const { client } = await getMaltaClient(mp);
  const res = await client.get(`https://${HOSTS[mp]}/dp/${asin}`, { validateStatus: () => true });
  const $ = cheerio.load(res.data);
  console.log('title:', ($('#productTitle').text() || '').trim().slice(0, 80));
  const result = extractPrice($);
  console.log('extractPrice result:', JSON.stringify(result));
  // Also show what each strict container yields
  for (const sel of ['#corePriceDisplay_desktop_feature_div', '#corePrice_feature_div', '#apex_desktop']) {
    const $c = $(sel).first();
    console.log(`${sel}: present=${$c.length > 0}`);
    if ($c.length > 0) {
      const $pay = $c.find('.a-price.priceToPay, .priceToPay .a-price');
      console.log(`  .priceToPay match count: ${$pay.length}`);
      $pay.each((i, el) => {
        const $el = $(el);
        const offscreen = $el.find('.a-offscreen').first().text().trim();
        const visible = $el.text().trim().slice(0, 80);
        console.log(`    [${i}] offscreen="${offscreen}" visible="${visible}"`);
      });
    }
  }
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
