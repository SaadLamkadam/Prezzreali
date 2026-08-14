import { Link } from 'react-router-dom';
import { Heart } from 'lucide-react';
import { useLocale } from '@/lib/i18n/LocaleContext';

interface FooterProps {
  compact?: boolean;
}

export function Footer({ compact = false }: FooterProps) {
  const { t } = useLocale();

  if (compact) {
    return (
      <footer className="border-t border-border/30 bg-background">
        <div className="container py-4 flex flex-wrap items-center justify-between gap-4 text-xs text-muted-foreground">
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            <span>🇩🇪 DE</span>
            <span>🇮🇹 IT</span>
            <span>🇫🇷 FR</span>
            <span>🇪🇸 ES</span>
          </div>
          <p className="text-xs text-muted-foreground/80">
            {t('copyright.line', { year: String(new Date().getFullYear()) })}
          </p>
        </div>
        <div className="container pb-3">
          <p className="text-xs text-muted-foreground text-center mt-4">
            PrezzReali earns a commission from Amazon when you buy through our links,
            at no extra cost to you.
          </p>
        </div>
      </footer>
    );
  }

  return (
    <footer className="border-t border-border/40 bg-secondary/20">
      <div className="container py-12 lg:py-16">
        <div className="grid grid-cols-2 md:grid-cols-5 gap-8 lg:gap-12 mb-10">
          {/* Brand */}
          <div className="col-span-2 md:col-span-1">
            <div className="flex items-center gap-2 mb-3">
              <img
                src="/prezzreali-mascot.png"
                alt=""
                className="h-8 w-auto object-contain"
                style={{ colorScheme: 'light' }}
              />
              <span className="font-semibold text-foreground" style={{ fontFamily: 'var(--font-display)' }}>
                PrezzReali
              </span>
            </div>
            <p className="text-sm text-muted-foreground max-w-[26ch]">{t('footer.tagline')}</p>
          </div>

          {/* Shop */}
          <div>
            <p className="label-eyebrow-dark mb-4">{t('footer.col.shop')}</p>
            <ul className="space-y-2.5 text-sm">
              <li><Link to="/compare" className="text-muted-foreground hover:text-foreground transition-colors">{t('footer.col.shop.compare')}</Link></li>
              <li><Link to="/amazon-cheapest-malta" className="text-muted-foreground hover:text-foreground transition-colors">{t('footer.col.shop.cheapest')}</Link></li>
              <li><Link to="/amazon-delivery-malta" className="text-muted-foreground hover:text-foreground transition-colors">{t('footer.col.shop.delivery')}</Link></li>
            </ul>
          </div>

          {/* About */}
          <div>
            <p className="label-eyebrow-dark mb-4">{t('footer.col.about')}</p>
            <ul className="space-y-2.5 text-sm">
              <li><Link to="/about" className="text-muted-foreground hover:text-foreground transition-colors">{t('footer.col.about.about')}</Link></li>
              <li><Link to="/how-it-works" className="text-muted-foreground hover:text-foreground transition-colors">{t('footer.col.about.how')}</Link></li>
            </ul>
          </div>

          {/* Legal */}
          <div>
            <p className="label-eyebrow-dark mb-4">Legal</p>
            <ul className="space-y-2.5 text-sm">
              <li><Link to="/privacy" className="text-muted-foreground hover:text-foreground transition-colors">Privacy Policy</Link></li>
              <li><Link to="/terms" className="text-muted-foreground hover:text-foreground transition-colors">Terms of Use</Link></li>
              <li><Link to="/affiliate-disclosure" className="text-muted-foreground hover:text-foreground transition-colors">Affiliate Disclosure</Link></li>
            </ul>
          </div>

          {/* Support */}
          <div>
            <p className="label-eyebrow-dark mb-4">{t('footer.col.support')}</p>
            <ul className="space-y-2.5 text-sm">
              <li>
                <Link to="/contact" className="text-muted-foreground hover:text-foreground transition-colors">
                  {t('footer.col.support.contact')}
                </Link>
              </li>
              <li>
                <Link to="/donate" className="inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground transition-colors">
                  <Heart className="h-3.5 w-3.5 text-destructive fill-destructive" />
                  {t('footer.col.support.donate')}
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <hr className="hairline-soft mb-6" />

        <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground mb-5">
          <span>Prices from:</span>
          <span>🇩🇪 Amazon.de</span>
          <span>🇮🇹 Amazon.it</span>
          <span>🇫🇷 Amazon.fr</span>
          <span>🇪🇸 Amazon.es</span>
        </div>

        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <p className="text-xs text-muted-foreground max-w-2xl leading-relaxed">
            {t('footer.privacyNotice')}
          </p>
          <p className="text-xs text-muted-foreground flex items-center gap-1 shrink-0">
            {(() => {
              const parts = t('footer.madeWithLove').split('❤');
              return (
                <>
                  <span>{parts[0]}</span>
                  <Heart className="h-3.5 w-3.5 text-destructive fill-destructive" />
                  <span>{parts[1] ?? ''}</span>
                </>
              );
            })()}
          </p>
        </div>

        <p className="mt-4 text-xs text-muted-foreground/80">
          {t('copyright.line', { year: new Date().getFullYear() })}
        </p>
        <p className="mt-2 text-xs text-muted-foreground/85">PrezzReali participates in the Amazon EU Associates Programme and earns commissions on qualifying purchases.</p>
      </div>
    </footer>
  );
}
