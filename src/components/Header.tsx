import { Link } from 'react-router-dom';
import { Heart } from 'lucide-react';
import { useLocale } from '@/lib/i18n/LocaleContext';
import { LanguageSelector } from '@/components/LanguageSelector';
import { ThemeToggle } from '@/components/ThemeToggle';

export function Header() {
  const { t } = useLocale();
  return (
    <header className="sticky top-0 z-50 w-full border-b border-border/40 bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80">
      <div className="container flex h-16 sm:h-20 items-center justify-between gap-2">
        <Link to="/" className="flex items-center group min-w-0" aria-label="PrezzReali home">
          <img
            src="/prezzreali-logo.png"
            alt="PrezzReali"
            width={512}
            height={170}
            decoding="async"
            fetchPriority="high"
            className="h-9 sm:h-11 w-auto object-contain transition-transform group-hover:scale-105 dark:hidden"
          />
          <img
            src="/prezzreali-logo-dark.png"
            alt="PrezzReali"
            width={512}
            height={170}
            decoding="async"
            fetchPriority="high"
            className="h-9 sm:h-11 w-auto object-contain transition-transform group-hover:scale-105 hidden dark:block"
          />
        </Link>
        <nav className="flex items-center gap-3 sm:gap-6 lg:gap-8 shrink-0">
          <Link
            to="/"
            className="label-eyebrow-dark hover:text-foreground/60 transition-colors hidden md:inline"
          >
            {t('nav.home')}
          </Link>
          <Link
            to="/compare"
            className="label-eyebrow-dark hover:text-foreground/60 transition-colors"
          >
            {t('nav.compare')}
          </Link>
          <Link
            to="/contact"
            className="label-eyebrow-dark hover:text-foreground/60 transition-colors hidden md:inline"
          >
            {t('nav.contact')}
          </Link>
          <Link
            to="/donate"
            className="label-eyebrow flex items-center gap-1.5 hover:text-foreground transition-colors"
            aria-label={t('nav.donate')}
            title={t('nav.donate')}
          >
            <Heart className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">{t('nav.donate')}</span>
          </Link>
          <span className="hidden sm:inline-block w-px h-4 bg-border/60" aria-hidden="true" />
          <ThemeToggle />
          <LanguageSelector />
        </nav>
      </div>
    </header>
  );
}
