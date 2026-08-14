import { useState, useEffect } from 'react';
import { SEOHead } from '@/components/SEOHead';
import { loadStripe } from '@stripe/stripe-js';
import { Elements, PaymentElement, useStripe, useElements } from '@stripe/react-stripe-js';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Heart, Loader2, AlertCircle, CheckCircle2 } from 'lucide-react';
import { useLocale } from '@/lib/i18n/LocaleContext';

const stripePromise = loadStripe(import.meta.env.VITE_STRIPE_PUBLIC_KEY);

const DONATION_AMOUNTS = [5, 10, 25, 50, 100];

interface DonationFormProps {
  clientSecret: string;
  onSuccess: () => void;
  amount: number;
}

function DonationForm({ clientSecret, onSuccess, amount }: DonationFormProps) {
  const { t } = useLocale();
  const stripe = useStripe();
  const elements = useElements();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!stripe || !elements || !clientSecret) {
      setError(t('donate.errorSystem'));
      return;
    }

    setIsLoading(true);
    setError(null);

    try {
      const submitResult = await elements.submit();
      if (submitResult.error) {
        setError(submitResult.error.message ?? t('donate.errorSystem'));
        setIsLoading(false);
        return;
      }

      const result = await stripe.confirmPayment({
        elements,
        clientSecret,
        confirmParams: {
          return_url: `${window.location.origin}/donate?success=true`,
        },
      });

      if (result.error) {
        setError(result.error.message || 'Payment failed');
      } else {
        onSuccess();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'An error occurred');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6 max-w-2xl mx-auto">
      {error && (
        <Alert className="border-red-500/30 bg-red-500/5">
          <AlertCircle className="h-4 w-4 text-red-600" />
          <AlertDescription className="text-red-600">{error}</AlertDescription>
        </Alert>
      )}

      <PaymentElement />

      <Button
        type="submit"
        disabled={isLoading || !stripe || !elements}
        size="lg"
        className="w-full"
      >
        {isLoading ? (
          <span className="flex items-center gap-2">
            <Loader2 className="h-5 w-5 animate-spin" />
            {t('donate.processing')}
          </span>
        ) : (
          <span className="flex items-center gap-2">
            <Heart className="h-5 w-5" />
            {t('donate.button', { amount: amount.toFixed(2) })}
          </span>
        )}
      </Button>
    </form>
  );
}

export default function Donate() {
  const { t } = useLocale();
  const [selectedAmount, setSelectedAmount] = useState(10);
  const [success, setSuccess] = useState(false);
  const [customAmount, setCustomAmount] = useState<string>('');
  const [clientSecret, setClientSecret] = useState<string>('');
  const [createIntentError, setCreateIntentError] = useState<string>('');

  const params = new URLSearchParams(window.location.search);
  const isSuccess = params.get('success') === 'true' || success;

  const finalAmount = customAmount ? parseFloat(customAmount) : selectedAmount;

  // Create payment intent when amount changes
  useEffect(() => {
    if (finalAmount > 0 && finalAmount <= 999999) {
      const createIntent = async () => {
        try {
          setCreateIntentError('');
          const res = await fetch('/api/donate/create-intent', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ amount: finalAmount }),
          });

          if (!res.ok) throw new Error(t('donate.errorInit'));

          const { clientSecret } = await res.json();
          setClientSecret(clientSecret);
        } catch (err) {
          setCreateIntentError(err instanceof Error ? err.message : t('donate.errorInit'));
        }
      };

      createIntent();
    }
  }, [finalAmount, t]);

  if (isSuccess) {
    return (
      <div className="min-h-screen flex flex-col bg-background">
        <Header />
        <main id="main-content" tabIndex={-1} className="flex-1 py-16 px-4">
          <div className="max-w-2xl mx-auto text-center space-y-6">
            <div className="flex justify-center">
              <div className="rounded-full bg-success/10 p-4">
                <CheckCircle2 className="h-16 w-16 text-success" />
              </div>
            </div>
            <h1 className="text-4xl font-bold text-foreground">{t('donate.successTitle')}</h1>
            <p className="text-xl text-muted-foreground">
              {t('donate.successMessage')}
            </p>
            <Button asChild className="mt-8">
              <a href="/compare">{t('donate.backButton')}</a>
            </Button>
          </div>
        </main>
        <Footer />
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <SEOHead
        title="Support PrezzReali | Donate"
        description="Help keep PrezzReali free and independent for Malta shoppers. Every contribution keeps prices honest and the lights on."
        canonicalUrl="https://prezzreali.mt/donate"
      />
      <Header />

      <main id="main-content" tabIndex={-1} className="flex-1 py-12 px-4">
        <div className="max-w-2xl mx-auto">
          {/* Hero */}
          <div className="text-center mb-12">
            <div className="flex justify-center mb-4">
              <Heart className="h-12 w-12 text-red-500" />
            </div>
            <h1 className="text-4xl font-bold text-foreground mb-2">{t('donate.heroTitle')}</h1>
            <p className="text-lg text-muted-foreground">
              {t('donate.heroSubtitle')}
            </p>
          </div>

          {/* Amount Selection */}
          <div className="mb-8">
            <label className="block text-sm font-medium text-foreground mb-4">
              {t('donate.amountLabel')}
            </label>
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-4">
              {DONATION_AMOUNTS.map((amount) => (
                <button
                  key={amount}
                  onClick={() => {
                    setSelectedAmount(amount);
                    setCustomAmount('');
                  }}
                  className={`py-3 px-4 rounded-lg font-semibold transition-all border-2 ${
                    selectedAmount === amount && !customAmount
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border hover:border-primary text-foreground'
                  }`}
                >
                  €{amount}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                placeholder={t('donate.customPlaceholder')}
                min="1"
                step="0.01"
                value={customAmount}
                onChange={(e) => {
                  setCustomAmount(e.target.value);
                  setSelectedAmount(0);
                }}
                className="flex-1 px-4 py-2 rounded-lg border border-border bg-background text-foreground placeholder:text-muted-foreground"
              />
              <span className="text-muted-foreground">€</span>
            </div>
          </div>

          {/* Payment Form */}
          {createIntentError && (
            <Alert className="mb-6 border-red-500/30 bg-red-500/5">
              <AlertCircle className="h-4 w-4 text-red-600" />
              <AlertDescription className="text-red-600">{createIntentError}</AlertDescription>
            </Alert>
          )}

          {clientSecret ? (
            <Elements
              stripe={stripePromise}
              options={{
                clientSecret,
                appearance: { theme: 'flat' },
              }}
            >
              <DonationForm
                clientSecret={clientSecret}
                onSuccess={() => setSuccess(true)}
                amount={finalAmount}
              />
            </Elements>
          ) : (
            <div className="text-center py-8 text-muted-foreground">
              {createIntentError ? t('donate.errorInit') : t('donate.initializing')}
            </div>
          )}

          {/* Info */}
          <div className="mt-12 p-6 rounded-lg bg-secondary/30 text-center">
            <p className="text-sm text-muted-foreground">
              {t('donate.stripeNotice')}
            </p>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
}
