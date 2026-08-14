import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useLocale } from '@/lib/i18n/LocaleContext';
import { LOCALES, Locale } from '@/lib/i18n/dictionary';
import { cn } from '@/lib/utils';

export function LanguageSelector() {
  const { locale, setLocale, t } = useLocale();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [open]);

  const handleSelect = (code: Locale) => {
    setLocale(code);
    setOpen(false);
  };

  const current = LOCALES.find((l) => l.code === locale) ?? LOCALES[0];

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="label-eyebrow-dark inline-flex items-center gap-1.5 hover:text-foreground/60 transition-colors"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={t('language.label')}
      >
        <span>{current.native}</span>
        <ChevronDown className={cn('h-3 w-3 transition-transform', open && 'rotate-180')} />
      </button>

      {open && (
        <ul
          role="listbox"
          aria-label={t('language.label')}
          className="absolute right-0 top-full mt-3 min-w-[8rem] bg-card border border-border/40 shadow-md py-2 z-50"
        >
          {LOCALES.map((l) => (
            <li key={l.code}>
              <button
                type="button"
                role="option"
                aria-selected={l.code === locale}
                onMouseDown={(e) => {
                  e.preventDefault();
                  handleSelect(l.code);
                }}
                onClick={() => handleSelect(l.code)}
                className={cn(
                  'w-full text-left px-4 py-2 text-sm hover:bg-secondary/50 transition-colors flex items-center justify-between gap-3',
                  l.code === locale ? 'text-foreground' : 'text-muted-foreground'
                )}
              >
                <span style={{ fontFamily: 'var(--font-display)', fontWeight: 500 }}>{l.label}</span>
                <span className="label-eyebrow">{l.native}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
