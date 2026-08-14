import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useLocale } from './LocaleContext';
import type { TranslationKey } from './dictionary';

// Exact-match map for static routes. Dynamic routes (e.g. /product/:slug)
// are handled by the prefix list below.
const ROUTE_TO_KEY: Record<string, TranslationKey> = {
  '/': 'page.title.home',
  '/compare': 'page.title.compare',
  '/donate': 'page.title.donate',
  '/contact': 'page.title.contact',
  '/how-it-works': 'page.title.howItWorks',
  '/amazon-delivery-malta': 'page.title.delivery',
  '/amazon-cheapest-malta': 'page.title.cheapest',
  '/admin-prezzreali': 'page.title.admin',
  '/admin-login': 'page.title.adminLogin',
};

const PREFIX_TO_KEY: Array<{ prefix: string; key: TranslationKey }> = [
  // /product/:slug — keep using the compare-style title until the page
  // sets its own document.title via the local SEOHead component.
  { prefix: '/product/', key: 'page.title.compare' },
];

export function useDocumentTitle() {
  const { t, locale } = useLocale();
  const { pathname } = useLocation();

  useEffect(() => {
    const exact = ROUTE_TO_KEY[pathname];
    if (exact) {
      document.title = t(exact);
      return;
    }
    const prefixed = PREFIX_TO_KEY.find((entry) => pathname.startsWith(entry.prefix));
    if (prefixed) {
      document.title = t(prefixed.key);
      return;
    }
    document.title = t('page.title.notFound');
  }, [pathname, locale, t]);
}
