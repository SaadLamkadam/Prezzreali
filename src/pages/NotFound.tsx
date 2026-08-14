import { useLocation } from "react-router-dom";
import { useEffect } from "react";
import { useLocale } from "@/lib/i18n/LocaleContext";
import { logger } from '@/lib/logger';

const NotFound = () => {
  const location = useLocation();
  const { t } = useLocale();

  useEffect(() => {
    logger.error("404 Error: User attempted to access non-existent route:", location.pathname);
  }, [location.pathname]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-background">
      <div className="text-center px-4">
        <p className="label-eyebrow mb-6">404</p>
        <h1
          className="mb-4 text-4xl text-foreground"
          style={{ fontFamily: 'var(--font-display)', fontWeight: 500, letterSpacing: '-0.02em' }}
        >
          {t('notFound.title')}
        </h1>
        <p className="mb-8 text-base text-muted-foreground max-w-sm mx-auto">{t('notFound.body')}</p>
        <a
          href="/"
          className="inline-flex items-center gap-1.5 text-sm text-foreground border-b border-current pb-0.5 hover:opacity-70 transition-opacity"
        >
          {t('notFound.cta')} →
        </a>
      </div>
    </div>
  );
};

export default NotFound;
