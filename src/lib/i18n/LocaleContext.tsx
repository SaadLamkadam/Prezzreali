import { createContext, useContext, useEffect, useMemo, useState, ReactNode } from 'react';
import { Locale, TranslationKey, translate, LOCALES, loadLocale } from './dictionary';

interface LocaleContextValue {
  locale: Locale;
  setLocale: (l: Locale) => void;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
}

const LocaleContext = createContext<LocaleContextValue | null>(null);
const STORAGE_KEY = 'pr_locale';

function detectInitialLocale(): Locale {
  if (typeof window === 'undefined') return 'en';
  const stored = window.localStorage.getItem(STORAGE_KEY) as Locale | null;
  if (stored && LOCALES.some((l) => l.code === stored)) return stored;
  const browser = window.navigator.language.slice(0, 2).toLowerCase();
  const match = LOCALES.find((l) => l.code === browser);
  return match ? match.code : 'en';
}

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(detectInitialLocale);
  // Bumped whenever a freshly-loaded locale chunk lands so consumers
  // re-render with the now-localised strings.
  const [, forceTick] = useState(0);

  useEffect(() => {
    document.documentElement.lang = locale;
    if (locale === 'en') return;
    let cancelled = false;
    void loadLocale(locale).then(() => {
      if (!cancelled) forceTick((n) => n + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [locale]);

  const setLocale = (l: Locale) => {
    setLocaleState(l);
    window.localStorage.setItem(STORAGE_KEY, l);
  };

  const value = useMemo<LocaleContextValue>(
    () => ({
      locale,
      setLocale,
      t: (key, vars) => translate(locale, key, vars),
    }),
    [locale],
  );

  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale() {
  const ctx = useContext(LocaleContext);
  return ctx ?? {
    locale: 'en' as Locale,
    setLocale: () => {},
    t: (key: TranslationKey, vars?: Record<string, string | number>) => translate('en', key, vars),
  };
}
