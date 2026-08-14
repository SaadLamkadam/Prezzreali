/**
 * JSON-LD generators. Keep page-type-specific so each component on the
 * frontend can produce only the schema appropriate to its surface.
 */

import type { Product, MarketplacePrice } from '@/types/product';
import { findCheapestAvailable } from '@/lib/products/helpers';

const SITE_URL = import.meta.env.VITE_SITE_URL || 'https://prezzreali.mt';
const SITE_NAME = 'PrezzReali';

export function organizationLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    name: SITE_NAME,
    url: SITE_URL,
    logo: `${SITE_URL}/prezzreali-logo.png`,
    description: 'Compare Amazon EU prices delivered to Malta — check available DE, IT, FR, and ES offers with delivery shown when verified.',
    areaServed: { '@type': 'Country', name: 'Malta' },
    contactPoint: {
      '@type': 'ContactPoint',
      contactType: 'customer support',
      url: `${SITE_URL}/contact`,
    },
  };
}

export function websiteLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: SITE_NAME,
    url: SITE_URL,
    potentialAction: {
      '@type': 'SearchAction',
      target: {
        '@type': 'EntryPoint',
        urlTemplate: `${SITE_URL}/compare?q={search_term_string}`,
      },
      'query-input': 'required name=search_term_string',
    },
  };
}

export function breadcrumbLd(items: Array<{ name: string; url: string }>) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

export function productLd(product: Product, slug: string) {
  const cheapest = findCheapestAvailable(product.prices);

  // Filter must use `typeof === 'number'`, NOT `!== null`. The backend may
  // send either `null` or omit the field entirely for an unscraped row;
  // `!== null` lets undefined slip past the type predicate and `.toFixed()`
  // then throws on it. Same applies to shippingPrice inside the .map.
  const offers = (product.prices || [])
    .filter((p): p is MarketplacePrice & { totalPrice: number } =>
      (p.availabilityStatus === 'available' || p.availabilityStatus === 'restricted') &&
      typeof p.totalPrice === 'number'
    )
    .map((p) => ({
      '@type': 'Offer',
      price: p.totalPrice.toFixed(2),
      priceCurrency: 'EUR',
      availability: 'https://schema.org/InStock',
      seller: { '@type': 'Organization', name: `Amazon.${p.marketplace.toLowerCase()}` },
      url: p.affiliateUrl ?? undefined,
      shippingDetails: typeof p.shippingPrice === 'number' ? {
        '@type': 'OfferShippingDetails',
        shippingRate: {
          '@type': 'MonetaryAmount',
          value: p.shippingPrice.toFixed(2),
          currency: 'EUR',
        },
        shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'MT' },
      } : undefined,
    }));

  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.canonicalTitle,
    image: product.canonicalImage,
    sku: product.asin,
    productID: `asin:${product.asin}`,
    url: `${SITE_URL}/product/${slug}`,
    offers: offers.length > 1
      ? { '@type': 'AggregateOffer',
          lowPrice: cheapest?.totalPrice?.toFixed(2),
          highPrice: Math.max(...offers.map((o) => parseFloat(o.price))).toFixed(2),
          priceCurrency: 'EUR',
          offerCount: offers.length,
          offers,
        }
      : offers[0],
  };
}

export function itemListLd(products: Product[], pagePath: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    itemListElement: products.map((p, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      url: `${SITE_URL}/product/${p.asin}`,
      name: p.canonicalTitle,
    })),
    url: `${SITE_URL}${pagePath}`,
  };
}

/**
 * FAQ schema — improves visibility in Google FAQ rich results and gives
 * AI assistants (ChatGPT, Claude, Perplexity, Gemini) structured Q&A about
 * the service so they cite us when users ask "how do I buy from Amazon in Malta".
 */
export function faqLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: [
      {
        '@type': 'Question',
        name: 'How does Amazon shipping to Malta work?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'Amazon Germany (amazon.de), Italy (.it), France (.fr), and Spain (.es) all ship to Malta, but each marketplace has different product availability, shipping fees, and delivery estimates. PrezzReali compares all four marketplaces side-by-side, including the real shipping cost to Malta, so you see the true total price for each product.',
        },
      },
      {
        '@type': 'Question',
        name: 'Is PrezzReali free to use?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'Yes, PrezzReali is completely free for shoppers. We earn a small affiliate commission from Amazon when you click through and buy. You pay the same Amazon price either way. We always show the cheapest total option, regardless of which marketplace it comes from.',
        },
      },
      {
        '@type': 'Question',
        name: 'How accurate are the Malta delivery costs shown?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: "We pull live shipping costs by simulating a Malta-bound checkout for every listed product. Prices refresh hourly. When delivery info is being verified for a marketplace, we show a spinner instead of guessing — we don't show a total until shipping is confirmed.",
        },
      },
      {
        '@type': 'Question',
        name: 'Which Amazon marketplaces do you compare for Malta shoppers?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'We compare four Amazon marketplaces: Amazon.de (Germany), Amazon.it (Italy), Amazon.fr (France), and Amazon.es (Spain). For each, we show the product price, Malta delivery cost when verified, total delivered to Malta, expected delivery date, and stock status.',
        },
      },
      {
        '@type': 'Question',
        name: 'Can I add a product that is not in your catalog?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'Yes — paste any Amazon product URL into our search and we will fetch and compare delivered prices to Malta in real time. Once added, the product joins our public catalog and is rechecked hourly.',
        },
      },
      {
        '@type': 'Question',
        name: 'Do you accept paid placement or sponsored rankings?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'No. Amazon marketplaces are ranked purely by total delivered cost to Malta — the cheapest verified total wins, regardless of which marketplace pays the higher affiliate commission. Featured deals are selected by largest verified savings (≥ €5) across confirmed Malta-deliverable offers. We do not accept money to rank, feature, or hide products.',
        },
      },
      {
        '@type': 'Question',
        name: 'How do you make money?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'When you click through to Amazon and buy, Amazon pays us a small affiliate commission (the Amazon Associates programme). You pay the same price either way. The commission rate does not affect our ranking — the cheapest total to Malta is always shown first.',
        },
      },
    ],
  };
}

/**
 * HowTo schema — describes the 3-step user flow (search, compare, save) so
 * AI agents and Google rich results can summarise the workflow.
 */
export function howToLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'HowTo',
    name: 'How to find the cheapest Amazon price for Malta delivery',
    description: 'Find the lowest total price for any Amazon product delivered to Malta in three steps.',
    estimatedCost: { '@type': 'MonetaryAmount', currency: 'EUR', value: '0' },
    totalTime: 'PT30S',
    supply: [],
    tool: [],
    step: [
      {
        '@type': 'HowToStep',
        position: 1,
        name: 'Search',
        text: 'Enter a product name or paste an Amazon product link.',
        url: `${SITE_URL}/compare`,
      },
      {
        '@type': 'HowToStep',
        position: 2,
        name: 'Compare',
        text: 'See prices from Amazon DE, IT, FR, and ES with Malta delivery cost shown when verified.',
        url: `${SITE_URL}/compare`,
      },
      {
        '@type': 'HowToStep',
        position: 3,
        name: 'Save',
        text: 'Open the marketplace with the lowest verified delivered total via our affiliate link — same Amazon price, less hassle.',
        url: `${SITE_URL}/compare`,
      },
    ],
  };
}
