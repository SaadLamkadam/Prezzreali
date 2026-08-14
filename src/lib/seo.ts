/**
 * SEO Utilities for PrezzReali
 * 
 * Malta-first, transparency-focused SEO infrastructure.
 */

import { Product, MarketplacePrice, Marketplace, MARKETPLACE_NAMES } from '@/types/product';
import { findCheapestAvailable, canHaveAffiliateLink } from '@/lib/products/helpers';

/**
 * Generate a URL-safe slug from a product title
 */
export function generateProductSlug(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
}

/**
 * Generate canonical URL for a product
 */
export function getProductCanonicalUrl(asin: string, title: string): string {
  void title;
  return `https://prezzreali.mt/product/${asin.toLowerCase()}`;
}

export function getProductPath(asin: string, title: string): string {
  void title;
  return `/product/${asin.toLowerCase()}`;
}

/**
 * Extract ASIN from product URL
 */
export function extractAsinFromUrl(url: string): string | null {
  const match = url.match(/(?:^|-)(B[A-Z0-9]{9}|\d{10})$/i);
  return match ? match[1].toUpperCase() : null;
}

/**
 * Generate page title for a product
 */
export function generateProductTitle(productName: string): string {
  return `${productName} – Amazon Prices Delivered to Malta | PrezzReali`;
}

/**
 * Generate meta description for a product
 */
export function generateProductDescription(product: Product): string {
  const cheapest = findCheapestAvailable(product.prices);

  if (cheapest && typeof cheapest.totalPrice === 'number') {
    return `Compare ${product.canonicalTitle} across Amazon DE, IT, FR and ES. From ${cheapest.currency}${cheapest.totalPrice.toFixed(2)} on ${MARKETPLACE_NAMES[cheapest.marketplace]} with Malta delivery.`;
  }

  return `Compare ${product.canonicalTitle} across Amazon DE, IT, FR and ES with delivery costs to Malta.`;
}

/**
 * Schema.org Product structured data
 */
export function generateProductSchema(product: Product): object {
  const cheapest = findCheapestAvailable(product.prices);
  const availableOffers = product.prices.filter(p => canHaveAffiliateLink(p) && p.totalPrice);

  const offers = availableOffers.map(price => ({
    '@type': 'Offer',
    'url': price.affiliateUrl,
    'priceCurrency': price.currency === '€' ? 'EUR' : 'GBP',
    'price': price.totalPrice?.toFixed(2),
    'availability': price.availabilityStatus === 'available' 
      ? 'https://schema.org/InStock' 
      : 'https://schema.org/LimitedAvailability',
    'seller': {
      '@type': 'Organization',
      'name': MARKETPLACE_NAMES[price.marketplace],
    },
    'shippingDetails': {
      '@type': 'OfferShippingDetails',
      'shippingDestination': {
        '@type': 'DefinedRegion',
        'addressCountry': 'MT',
      },
      'deliveryTime': {
        '@type': 'ShippingDeliveryTime',
        'transitTime': {
          '@type': 'QuantitativeValue',
          'minValue': 4,
          'maxValue': 12,
          'unitCode': 'DAY',
        },
      },
      'shippingRate': {
        '@type': 'MonetaryAmount',
        'value': price.shippingPrice?.toFixed(2) || '0',
        'currency': price.currency === '€' ? 'EUR' : 'GBP',
      },
    },
  }));

  const schema: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    'name': product.canonicalTitle,
    'image': product.canonicalImage,
    'sku': product.asin,
    'gtin13': product.asin, // ASIN as identifier
    'description': `${product.canonicalTitle} - Compare prices from Amazon EU marketplaces with real shipping costs to Malta.`,
  };

  if (offers.length > 0) {
    if (offers.length === 1) {
      schema['offers'] = offers[0];
    } else {
      schema['offers'] = {
        '@type': 'AggregateOffer',
        'lowPrice': cheapest?.totalPrice?.toFixed(2),
        'highPrice': Math.max(...availableOffers.map(o => o.totalPrice || 0)).toFixed(2),
        'priceCurrency': cheapest?.currency === '€' ? 'EUR' : 'GBP',
        'offerCount': offers.length,
        'offers': offers,
      };
    }
  }

  return schema;
}

/**
 * Schema.org WebSite structured data
 */
export function generateWebsiteSchema(): object {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    'name': 'PrezzReali',
    'url': 'https://prezzreali.mt/',
    'description': 'Compare Amazon prices with real shipping costs to Malta',
    'potentialAction': {
      '@type': 'SearchAction',
      'target': {
        '@type': 'EntryPoint',
        'urlTemplate': 'https://prezzreali.mt/compare?q={search_term_string}',
      },
      'query-input': 'required name=search_term_string',
    },
  };
}

/**
 * Schema.org Organization structured data
 */
export function generateOrganizationSchema(): object {
  return {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    'name': 'PrezzReali',
    'url': 'https://prezzreali.mt/',
    'logo': 'https://prezzreali.mt/prezzreali-logo.png',
    'description': 'Malta\'s honest Amazon price comparison engine',
    'areaServed': {
      '@type': 'Country',
      'name': 'Malta',
    },
    'sameAs': [
      // Add social links when available
    ],
  };
}

/**
 * Schema.org FAQPage structured data
 */
export function generateFAQSchema(faqs: Array<{ question: string; answer: string }>): object {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    'mainEntity': faqs.map(faq => ({
      '@type': 'Question',
      'name': faq.question,
      'acceptedAnswer': {
        '@type': 'Answer',
        'text': faq.answer,
      },
    })),
  };
}

/**
 * Generate breadcrumb structured data
 */
export function generateBreadcrumbSchema(items: Array<{ name: string; url: string }>): object {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    'itemListElement': items.map((item, index) => ({
      '@type': 'ListItem',
      'position': index + 1,
      'name': item.name,
      'item': item.url,
    })),
  };
}

/**
 * SEO-friendly explanatory text for product pages
 */
export function generateProductExplanation(product: Product): string {
  const availableMarkets = product.prices
    .filter(p => canHaveAffiliateLink(p))
    .map(p => MARKETPLACE_NAMES[p.marketplace]);
  
  const unavailableMarkets = product.prices
    .filter(p => !canHaveAffiliateLink(p))
    .map(p => MARKETPLACE_NAMES[p.marketplace]);

  let text = `We compare ${product.canonicalTitle} prices across Amazon Germany, Italy, France, and Spain, including real shipping costs to Malta. `;
  
  if (availableMarkets.length > 0) {
    text += `Currently available with Malta delivery from: ${availableMarkets.join(', ')}. `;
  }
  
  if (unavailableMarkets.length > 0) {
    text += `Not available or not shipping to Malta from: ${unavailableMarkets.join(', ')}. `;
  }
  
  text += `Only options that actually deliver to Malta are ranked. Some Amazon prices may appear lower but won't ship here.`;
  
  return text;
}
