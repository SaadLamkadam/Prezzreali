import { hydrate } from '../services/productHydrator.js';
import { sanitizePriceRow } from '../services/priceSanity.js';

async function main() {
  const asin = process.argv[2] || 'B00LH3DMUO';
  const marketplace = process.argv[3] || 'DE';
  
  // Set NATIVE_MALTA_IP so we simulate the environment the user has on Railway
  process.env.NATIVE_MALTA_IP = 'true';

  try {
    const update = await hydrate(asin, marketplace, { mode: 'refresh' });
    console.log("Raw Hydrate Output:", JSON.stringify(update, null, 2));

    const sanitized = sanitizePriceRow({ ...update, asin, marketplace });
    console.log("Sanitized Output:", JSON.stringify(sanitized, null, 2));
    
  } catch (err) {
    console.error("Hydration Error:", err);
  }
}

main();
