/**
 * SEO Head Component
 * 
 * Handles dynamic meta tags, structured data, and canonical URLs.
 * Uses React Helmet pattern for SSR-ready meta management.
 */

import { useEffect } from 'react';
import { Product } from '@/types/product';
import {
  generateProductTitle,
  generateProductDescription,
  generateProductSchema,
  generateWebsiteSchema,
  generateOrganizationSchema,
  generateBreadcrumbSchema,
  getProductCanonicalUrl,
} from '@/lib/seo';

interface SEOHeadProps {
  title?: string;
  description?: string;
  canonicalUrl?: string;
  type?: 'website' | 'product' | 'article';
  product?: Product;
  noIndex?: boolean;
  breadcrumbs?: Array<{ name: string; url: string }>;
}

/**
 * Update document head with SEO meta tags
 */
export function SEOHead({
  title = 'PrezzReali - Real Amazon Prices Delivered to Malta',
  description = 'Compare Amazon prices across DE, IT, FR and ES with real shipping costs to Malta.',
  canonicalUrl,
  type = 'website',
  product,
  noIndex = false,
  breadcrumbs,
}: SEOHeadProps) {
  useEffect(() => {
    // Update title
    document.title = product
      ? generateProductTitle(product.canonicalTitle)
      : title;

    // Update meta description
    const metaDescription = document.querySelector('meta[name="description"]');
    const descContent = product
      ? generateProductDescription(product)
      : description;
    if (metaDescription) {
      metaDescription.setAttribute('content', descContent);
    }

    // Update canonical — only if an explicit URL is provided or we have a product
    const canonicalHref = product
      ? getProductCanonicalUrl(product.asin, product.canonicalTitle)
      : canonicalUrl;

    if (canonicalHref) {
      let canonical = document.querySelector('link[rel="canonical"]');
      if (canonical) {
        canonical.setAttribute('href', canonicalHref);
      } else {
        canonical = document.createElement('link');
        canonical.setAttribute('rel', 'canonical');
        canonical.setAttribute('href', canonicalHref);
        document.head.appendChild(canonical);
      }
    }

    // Update robots
    let robots = document.querySelector('meta[name="robots"]');
    if (!robots) {
      robots = document.createElement('meta');
      robots.setAttribute('name', 'robots');
      document.head.appendChild(robots);
    }
    robots.setAttribute('content', noIndex ? 'noindex, nofollow' : 'index, follow');

    // Update geo meta tags (Malta)
    const geoTags: Record<string, string> = {
      'geo.region': 'MT',
      'geo.placename': 'Malta',
      'geo.position': '35.8997;14.5147',
      'ICBM': '35.8997, 14.5147',
    };
    Object.entries(geoTags).forEach(([name, content]) => {
      let tag = document.querySelector(`meta[name="${name}"]`);
      if (!tag) {
        tag = document.createElement('meta');
        tag.setAttribute('name', name);
        document.head.appendChild(tag);
      }
      tag.setAttribute('content', content);
    });

    // Update OG tags
    const ogTags: Record<string, string> = {
      'og:title': product
        ? `${product.canonicalTitle} — Compare Amazon EU prices for Malta | PrezzReali`
        : title,
      'og:description': descContent,
      'og:url': canonicalHref,
      'og:type': type === 'product' ? 'product' : 'website',
      'og:site_name': 'PrezzReali',
    };

    if (product?.canonicalImage) {
      ogTags['og:image'] = product.canonicalImage;
    }

    Object.entries(ogTags).forEach(([property, content]) => {
      let tag = document.querySelector(`meta[property="${property}"]`);
      if (!tag) {
        tag = document.createElement('meta');
        tag.setAttribute('property', property);
        document.head.appendChild(tag);
      }
      tag.setAttribute('content', content);
    });

    // Add structured data
    const existingSchemas = document.querySelectorAll('script[type="application/ld+json"]');
    existingSchemas.forEach(s => s.remove());

    const schemas: object[] = [
      generateWebsiteSchema(),
      generateOrganizationSchema(),
    ];

    if (product) {
      schemas.push(generateProductSchema(product));
    }

    if (breadcrumbs && breadcrumbs.length > 0) {
      schemas.push(generateBreadcrumbSchema(breadcrumbs));
    }

    schemas.forEach(schema => {
      const script = document.createElement('script');
      script.type = 'application/ld+json';
      script.textContent = JSON.stringify(schema);
      document.head.appendChild(script);
    });

    // Cleanup function
    return () => {
      // Schemas will be replaced on next render
    };
  }, [title, description, canonicalUrl, type, product, noIndex, breadcrumbs]);

  return null; // This component only manages head tags
}

export default SEOHead;
