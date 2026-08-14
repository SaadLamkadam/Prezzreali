/**
 * Product Alert Signup Component
 *
 * Shows when a product is not available, allowing users to subscribe
 * for notifications when it becomes available.
 *
 * RULES:
 * - No account required (frictionless)
 * - Only show for structurally valid products
 * - Never show for ambiguous/phantom products
 */

import { useState } from 'react';
import { Bell, Check, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { alertsApi } from '@/lib/api';
import { z } from 'zod';
import { useLocale } from '@/lib/i18n/LocaleContext';
import { logger } from '@/lib/logger';

interface ProductAlertSignupProps {
  // For known products in DB
  canonicalProductId?: string;
  // For searched products not in DB
  searchQuery?: string;
  queryDimensions?: Record<string, unknown>;
  productTitle: string;
  /**
   * Optional starting price threshold (EUR) — typically the current
   * cheapest delivered total. The user can lower it to set a target
   * for the price-watch alert. Omit to render only the back-in-stock
   * variant (no threshold input).
   */
  defaultPriceThreshold?: number;
  currency?: string;
  /** Compact mode: render only email input + submit, no heading or description. */
  compact?: boolean;
}

const emailSchema = z.string().email();
const priceSchema = z.number().positive().max(100000);

export function ProductAlertSignup({
  canonicalProductId,
  searchQuery,
  queryDimensions,
  productTitle,
  defaultPriceThreshold,
  currency = '€',
  compact = false,
}: ProductAlertSignupProps) {
  const { t } = useLocale();
  const [email, setEmail] = useState('');
  const [priceInput, setPriceInput] = useState(
    defaultPriceThreshold !== undefined ? String(defaultPriceThreshold) : ''
  );
  const [status, setStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [errorMessage, setErrorMessage] = useState('');
  const showPriceInput = defaultPriceThreshold !== undefined;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');

    const result = emailSchema.safeParse(email);
    if (!result.success) {
      setErrorMessage(t('alert.errorInvalidEmail'));
      return;
    }

    let priceThreshold: number | undefined;
    if (showPriceInput && priceInput.trim() !== '') {
      const parsed = Number.parseFloat(priceInput);
      const priceResult = priceSchema.safeParse(parsed);
      if (!priceResult.success) {
        setErrorMessage(t('alert.errorInvalidPrice'));
        return;
      }
      priceThreshold = priceResult.data;
    }

    setStatus('loading');

    try {
      await alertsApi.create({
        email: email.toLowerCase().trim(),
        canonical_product_id: canonicalProductId,
        search_query: searchQuery,
        query_dimensions: queryDimensions,
        priceThreshold,
      });
      setStatus('success');
    } catch (err) {
      logger.error('Failed to create alert:', err);
      setStatus('error');
      setErrorMessage(t('alert.errorGeneric'));
    }
  };

  if (status === 'success') {
    if (compact) {
      return (
        <div className="flex items-center gap-1.5 text-xs text-primary">
          <Check className="h-3.5 w-3.5" />
          <span>{t('alert.successTitle')}</span>
        </div>
      );
    }
    return (
      <div className="bg-primary/5 border border-primary/20 rounded-lg p-6 text-center">
        <div className="flex items-center justify-center gap-2 text-primary mb-2">
          <Check className="h-5 w-5" />
          <span className="font-medium">{t('alert.successTitle')}</span>
        </div>
        <p className="text-sm text-muted-foreground">
          {t('alert.successMessage', { email, title: productTitle })}
        </p>
      </div>
    );
  }

  if (compact) {
    return (
      <form onSubmit={handleSubmit} className="flex gap-1.5">
        <Input
          type="email"
          placeholder={t('alert.emailPlaceholder')}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="flex-1 h-7 text-xs"
          disabled={status === 'loading'}
          aria-label={t('alert.emailAriaLabel')}
        />
        <Button type="submit" size="sm" className="h-7 px-2 text-xs" disabled={status === 'loading'}>
          {status === 'loading' ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <Bell className="h-3 w-3" />
          )}
        </Button>
      </form>
    );
  }

  return (
    <div className="bg-muted/30 border border-border rounded-lg p-6">
      <div className="flex items-start gap-3 mb-4">
        <Bell className="h-5 w-5 text-primary mt-0.5" />
        <div>
          <h3 className="font-medium text-foreground">
            {t('alert.title')}
          </h3>
          <p className="text-sm text-muted-foreground mt-1">
            {t('alert.subtitle')}
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-2">
        {showPriceInput && (
          <div className="flex items-center gap-2">
            <label className="text-xs text-muted-foreground whitespace-nowrap">
              {t('alert.priceLabel', { currency })}
            </label>
            <Input
              type="number"
              inputMode="decimal"
              step="0.01"
              min="0"
              max="100000"
              placeholder={String(defaultPriceThreshold)}
              value={priceInput}
              onChange={(e) => setPriceInput(e.target.value)}
              className="flex-1"
              disabled={status === 'loading'}
              aria-label={t('alert.priceAriaLabel')}
            />
          </div>
        )}
        <div className="flex gap-2">
          <Input
            type="email"
            placeholder={t('alert.emailPlaceholder')}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="flex-1"
            disabled={status === 'loading'}
            aria-label={t('alert.emailAriaLabel')}
          />
          <Button type="submit" disabled={status === 'loading'}>
            {status === 'loading' ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              t('alert.button')
            )}
          </Button>
        </div>
      </form>

      {errorMessage && (
        <p className="text-sm text-destructive mt-2">{errorMessage}</p>
      )}

      <p className="text-xs text-muted-foreground mt-3">
        {t('alert.privacyNotice')}
      </p>
    </div>
  );
}
