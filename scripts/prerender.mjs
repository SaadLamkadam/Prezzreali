/**
 * Build-time prerender: generates per-route HTML with correct title,
 * description, canonical, and OG tags injected into the Vite build output.
 *
 * No browser required — pure string replacement against the built index.html.
 * Runs automatically as `postbuild` via package.json.
 *
 * Why: Vercel serves these static HTML files for crawlers and first loads.
 * React Router then hydrates client-side. Dynamic routes (/compare, /product/*)
 * remain SPA-only and are handled by the catch-all in vercel.json.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const distDir = join(__dirname, '..', 'dist');

const template = readFileSync(join(distDir, 'index.html'), 'utf8');

const BASE = 'https://prezzreali.mt';

/** @type {Array<{path: string, title: string, description: string}>} */
const routes = [
  {
    path: '/how-it-works',
    title: 'How It Works | PrezzReali',
    description:
      'Learn how PrezzReali compares Amazon DE, IT, FR and ES prices with accurate Malta shipping costs — so you see the true delivered price before you buy.',
  },
  {
    path: '/compare',
    title: 'Compare Amazon Prices for Malta | PrezzReali',
    description:
      'Search any product and compare Amazon DE, IT, FR and ES prices with real Malta delivery costs included. No hidden fees.',
  },
  {
    path: '/amazon-delivery-malta',
    title: 'Amazon Delivery to Malta: Complete Guide 2026 | PrezzReali',
    description:
      'Everything you need to know about Amazon shipping to Malta — which marketplaces ship, typical costs, and how to find the cheapest option.',
  },
  {
    path: '/amazon-cheapest-malta',
    title: 'Cheapest Amazon for Malta (2026) | PrezzReali',
    description:
      'Find the cheapest Amazon marketplace for Malta delivery. PrezzReali compares DE, IT, FR and ES including all shipping costs.',
  },
  {
    path: '/about/data-quality',
    title: 'Data Quality | PrezzReali',
    description:
      'How PrezzReali ensures accurate, up-to-date Amazon prices and real shipping costs for Malta shoppers. Transparency by design.',
  },
  {
    path: '/donate',
    title: 'Support PrezzReali | Donate',
    description:
      'Help keep PrezzReali free and independent for Malta shoppers. Every contribution keeps prices honest and the lights on.',
  },
  {
    path: '/contact',
    title: 'Contact | PrezzReali',
    description:
      'Get in touch with the PrezzReali team. Report a bug, share feedback, or just say hello.',
  },
];

function injectMeta(html, { path, title, description }) {
  const canonical = `${BASE}${path}`;
  return html
    .replace(/<title>[^<]*<\/title>/, `<title>${title}</title>`)
    .replace(/(<meta name="description" content=")[^"]*(")/,  `$1${description}$2`)
    .replace(/(<link rel="canonical" href=")[^"]*(")/,        `$1${canonical}$2`)
    .replace(/(<meta property="og:title" content=")[^"]*(")/,       `$1${title}$2`)
    .replace(/(<meta property="og:description" content=")[^"]*(")/,  `$1${description}$2`)
    .replace(/(<meta property="og:url" content=")[^"]*(")/,          `$1${canonical}$2`)
    .replace(/(<meta name="twitter:title" content=")[^"]*(")/,       `$1${title}$2`)
    .replace(/(<meta name="twitter:description" content=")[^"]*(")/,  `$1${description}$2`)
    .replace(/(<meta name="twitter:url" content=")[^"]*(")/,         `$1${canonical}$2`);
}

for (const route of routes) {
  const dir = join(distDir, route.path);
  mkdirSync(dir, { recursive: true });
  const html = injectMeta(template, route);
  writeFileSync(join(dir, 'index.html'), html);
  console.log(`✓  ${route.path}`);
}

console.log(`\nPrerendered ${routes.length} routes into dist/`);
