import { useState } from 'react';
import { Share2, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { toast } from '@/hooks/use-toast';
import { useLocale } from '@/lib/i18n/LocaleContext';
import { cn } from '@/lib/utils';
import type { Product } from '@/types/product';
import { findCheapestAvailable, formatPrice } from '@/lib/products/helpers';
import { trackShareInitiated, trackShareCompleted } from '@/lib/analyticsTracker';

interface ShareButtonProps {
  product: Product;
  className?: string;
}

const LOCALE_BCP47: Record<string, string> = {
  en: 'en-GB', it: 'it-IT', mt: 'mt-MT', es: 'es-ES', fr: 'fr-FR', de: 'de-DE',
};

/**
 * Per-result share button. Routes through Web Share API on mobile and
 * falls back to clipboard on desktop. Always shares a canonical
 * /compare?q=<ASIN> URL — never the in-page URL, which may carry
 * search-state params or be midway through hydration.
 */
export function ShareButton({ product, className }: ShareButtonProps) {
  const { t, locale } = useLocale();
  const [copied, setCopied] = useState(false);
  const localeBcp47 = LOCALE_BCP47[locale] || 'en-GB';

  const cheapest = findCheapestAvailable(product.prices);
  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'https://prezzreali.com';
  const shareUrl = `${origin}/compare?q=${encodeURIComponent(product.asin)}`;

  // Build share text. Cheapest price gets pride of place; we deliberately
  // don't bake the price into the URL so a friend opening the link tomorrow
  // sees fresh data, not a stale snapshot.
  const priceLine = cheapest
    ? t('share.priceLine', {
        amount: formatPrice(cheapest.totalPrice, cheapest.currency, localeBcp47),
        marketplace: cheapest.marketplace,
      })
    : t('share.noPriceLine');

  const shareTitle = product.canonicalTitle;
  const shareText = `${shareTitle}\n${priceLine}`;

  const handleShare = async () => {
    trackShareInitiated(product.asin);

    const shareData: ShareData = {
      title: shareTitle,
      text: shareText,
      url: shareUrl,
    };

    // Native share (mobile): the OS sheet covers WhatsApp / Messenger /
    // Telegram / SMS / Mail in one tap.
    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      (typeof navigator.canShare !== 'function' || navigator.canShare(shareData))
    ) {
      try {
        await navigator.share(shareData);
        trackShareCompleted(product.asin, 'native');
        return;
      } catch (err) {
        // User cancelled — not an error worth surfacing. Fall through to
        // clipboard only when share genuinely failed (not AbortError).
        if (err instanceof DOMException && err.name === 'AbortError') return;
      }
    }

    // Clipboard fallback (desktop, or older mobile browsers).
    try {
      await navigator.clipboard.writeText(`${shareText}\n${shareUrl}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
      toast({ description: t('share.copied') });
      trackShareCompleted(product.asin, 'clipboard');
    } catch {
      toast({
        variant: 'destructive',
        description: t('share.failed'),
      });
    }
  };

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={handleShare}
      className={cn('gap-1.5', className)}
      aria-label={t('share.button')}
    >
      {copied ? (
        <Check className="h-3.5 w-3.5" aria-hidden="true" />
      ) : (
        <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
      )}
      <span>{copied ? t('share.copiedShort') : t('share.button')}</span>
    </Button>
  );
}
