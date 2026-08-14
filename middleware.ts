import { next } from '@vercel/edge';

const BACKEND = 'https://malta-price-compare-production.up.railway.app';
const SITE_URL = 'https://prezzreali.mt';

export const config = {
  matcher: ['/product/:asin*'],
};

function esc(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export default async function middleware(request: Request) {
  const url = new URL(request.url);
  const segment = url.pathname.replace(/^\/product\//, '').split('/')[0];
  const asin = segment?.toUpperCase();
  if (!asin || !/^[A-Z0-9]{10}$/.test(asin)) return next();

  const accept = request.headers.get('accept') || '';
  if (!accept.includes('text/html')) return next();

  try {
    const [productRes, htmlRes] = await Promise.all([
      fetch(`${BACKEND}/api/products/${asin}`, { signal: AbortSignal.timeout(4000) }),
      fetch(`${SITE_URL}/index.html`,           { signal: AbortSignal.timeout(4000) }),
    ]);
    if (!productRes.ok || !htmlRes.ok) return next();

    const [product, html] = await Promise.all([
      productRes.json() as Promise<any>,
      htmlRes.text(),
    ]);

    const title = String(product.canonicalTitle || asin).slice(0, 120);
    const image = product.canonicalImage || `${SITE_URL}/prezzreali-logo.png`;

    const cheapest = ((product.prices || []) as any[])
      .filter((p: any) => p.basePrice != null &&
        (p.availabilityStatus === 'available' || p.availabilityStatus === 'restricted'))
      .sort((a: any, b: any) => (a.basePrice ?? Infinity) - (b.basePrice ?? Infinity))[0];

    const description = cheapest
      ? `${title} — from €${Number(cheapest.basePrice).toFixed(2)} on Amazon.${cheapest.marketplace.toLowerCase()}. Compare all 4 EU Amazon marketplaces delivered to Malta.`
      : `Compare ${title} prices across Amazon DE, IT, FR and ES. Find the cheapest price delivered to Malta.`;

    const offer = cheapest ? {
      '@type': 'Offer',
      price: Number(cheapest.basePrice).toFixed(2),
      priceCurrency: 'EUR',
      availability: 'https://schema.org/InStock',
      url: cheapest.affiliateUrl || `${SITE_URL}/product/${asin.toLowerCase()}`,
    } : undefined;

    const ld = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: title,
      image,
      sku: asin,
      productID: `asin:${asin}`,
      url: `${SITE_URL}/product/${asin.toLowerCase()}`,
      ...(offer ? { offers: offer } : {}),
    });

    const injected = `
<title>${esc(title)} — Best Malta Price | PrezzReali</title>
<meta name="description" content="${esc(description)}" />
<meta property="og:title" content="${esc(title)} | PrezzReali" />
<meta property="og:description" content="${esc(description)}" />
<meta property="og:image" content="${esc(image)}" />
<meta property="og:url" content="${SITE_URL}/product/${asin.toLowerCase()}" />
<meta property="og:type" content="product" />
<link rel="canonical" href="${SITE_URL}/product/${asin.toLowerCase()}" />
<script type="application/ld+json">${ld}</script>`;

    const patched = html.replace('</head>', `${injected}\n</head>`);

    return new Response(patched, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
        'X-PRZ-SEO': '1',
      },
    });
  } catch {
    return next();
  }
}
