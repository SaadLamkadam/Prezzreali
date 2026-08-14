import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2, Link as LinkIcon, AlertCircle, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { productsApi } from '@/lib/api';
import { canonicalizeAmazonInput } from '@/lib/amazonUrl';
import { useLocale } from '@/lib/i18n/LocaleContext';

interface IngestByUrlProps {
  initialQuery?: string;
}

/**
 * Empty-state component shown when a search returned no results.
 * Lets the user paste an Amazon URL to grow the catalog on demand.
 */
export function IngestByUrl({ initialQuery = '' }: IngestByUrlProps) {
  const { t } = useLocale();
  const navigate = useNavigate();
  const [url, setUrl] = useState(
    initialQuery && initialQuery.includes('amazon.') ? initialQuery : ''
  );
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [error, setError] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    const result = canonicalizeAmazonInput(url.trim());
    if (!result.success || !result.asin) {
      setError(result.error || t('ingest.errorInvalid'));
      setStatus('error');
      return;
    }

    setStatus('loading');
    try {
      const product = await productsApi.ingest({
        url: url.trim(),
        asin: result.asin,
        marketplace: result.marketplace || undefined,
      });
      navigate(`/product/${product.asin.toLowerCase()}`);
    } catch (err) {
      setError((err as Error).message || t('ingest.errorGeneric'));
      setStatus('error');
    }
  }

  return (
    <div className="rounded-2xl border border-dashed border-border bg-card p-6 max-w-2xl mx-auto">
      <div className="flex items-start gap-3 mb-4">
        <Plus className="h-5 w-5 text-primary mt-0.5" />
        <div>
          <h3 className="font-medium text-foreground">{t('ingest.title')}</h3>
          <p className="text-sm text-muted-foreground">
            {t('ingest.description')}
          </p>
        </div>
      </div>

      <form onSubmit={submit} className="flex gap-2">
        <div className="relative flex-1">
          <LinkIcon className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            type="url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://www.amazon.de/dp/B09V3KXJPB"
            className="pl-9"
            disabled={status === 'loading'}
          />
        </div>
        <Button type="submit" disabled={status === 'loading' || url.trim().length === 0}>
          {status === 'loading' ? <Loader2 className="h-4 w-4 animate-spin" /> : t('ingest.button')}
        </Button>
      </form>

      {error && status === 'error' && (
        <div className="flex items-center gap-2 mt-3 text-sm text-destructive">
          <AlertCircle className="h-4 w-4" />
          <span>{error}</span>
        </div>
      )}
    </div>
  );
}
