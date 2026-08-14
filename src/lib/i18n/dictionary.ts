import en from './locales/en';

export type Locale = 'en' | 'it' | 'mt' | 'es' | 'fr' | 'de';

export const LOCALES: { code: Locale; label: string; native: string }[] = [
  { code: 'en', label: 'English', native: 'EN' },
  { code: 'it', label: 'Italiano', native: 'IT' },
  { code: 'mt', label: 'Malti', native: 'MT' },
  { code: 'es', label: 'Español', native: 'ES' },
  { code: 'fr', label: 'Français', native: 'FR' },
  { code: 'de', label: 'Deutsch', native: 'DE' },
];

export type TranslationKey = string;

type Dict = Record<string, string>;

// English ships in the initial bundle so we always have a synchronous
// fallback. Every other locale is dynamically imported on first request,
// caching the result for the rest of the session.
const dictionaries: Partial<Record<Locale, Dict>> = { en };

const inflight: Partial<Record<Locale, Promise<Dict>>> = {};

const loaders: Record<Exclude<Locale, 'en'>, () => Promise<{ default: Dict }>> = {
  it: () => import('./locales/it'),
  mt: () => import('./locales/mt'),
  es: () => import('./locales/es'),
  fr: () => import('./locales/fr'),
  de: () => import('./locales/de'),
};

/**
 * Load a locale's dictionary on demand. English is already loaded; every
 * other locale is a dynamically-imported chunk so the initial bundle
 * stays small.
 */
export async function loadLocale(locale: Locale): Promise<Dict> {
  if (dictionaries[locale]) return dictionaries[locale]!;
  if (inflight[locale]) return inflight[locale]!;
  if (locale === 'en') return en;

  const loader = loaders[locale];
  inflight[locale] = loader().then((mod) => {
    dictionaries[locale] = mod.default;
    delete inflight[locale];
    return mod.default;
  });
  return inflight[locale]!;
}

/**
 * Resolve a translation key against the active locale.
 *
 * If the locale's dictionary hasn't been loaded yet (the user just switched
 * to it and the chunk is still in flight), we fall back to English so the
 * UI never renders a raw key.
 */
export function translate(
  locale: Locale,
  key: TranslationKey,
  vars?: Record<string, string | number>,
): string {
  const dict = dictionaries[locale];
  const fallback = dictionaries.en!;
  const raw = (dict && dict[key]) ?? fallback[key] ?? key;
  if (!vars) return raw;
  return raw.replace(/\{(\w+)\}/g, (_, name: string) =>
    name in vars ? String(vars[name]) : `{${name}}`,
  );
}
