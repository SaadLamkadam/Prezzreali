/**
 * Amazon Malta Shopping - SEO landing page
 *
 * Targets: "amazon malta shopping", "buy from amazon malta", "amazon eu malta delivery"
 */

import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SEOHead } from '@/components/SEOHead';
import { generateFAQSchema } from '@/lib/seo';
import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import {
  Globe2,
  Truck,
  Receipt,
  Coins,
  Calculator,
  ArrowRight,
  CheckCircle2,
} from 'lucide-react';

const faqs = [
  {
    question: 'Can I shop on Amazon from Malta?',
    answer:
      'Yes. Malta does not have its own Amazon storefront, but you can order from Amazon.de, Amazon.it, Amazon.fr and Amazon.es. All four deliver to Malta on many items, though shipping costs and delivery times vary by marketplace and seller.',
  },
  {
    question: 'How long does Amazon delivery to Malta take?',
    answer:
      'Typical delivery to Malta is 4–10 working days. Amazon Italy is often the fastest due to geographical proximity. Amazon Germany usually has the widest stock. Delivery times depend on whether the item is sold and shipped by Amazon directly or by a third-party seller.',
  },
  {
    question: 'How does VAT work when shopping on Amazon from Malta?',
    answer:
      'For purchases from Amazon EU marketplaces (DE, IT, FR, ES), VAT is included in the displayed price under EU cross-border VAT rules. You do not pay additional VAT at customs because Malta is part of the EU single market. Always check the final order summary before paying — VAT handling for marketplace third-party sellers can occasionally differ.',
  },
  {
    question: 'Why do prices differ between Amazon DE, IT, FR and ES?',
    answer:
      'Each Amazon marketplace operates independently with different sellers, stock levels, promotions and shipping policies. The same product can be €20 cheaper on one marketplace and €15 more expensive to ship from there — which is why comparing the delivered total matters more than comparing the list price.',
  },
  {
    question: 'How do I get the best total price on Amazon from Malta?',
    answer:
      'Compare item price plus delivery cost across all four marketplaces. The cheapest list price is rarely the cheapest delivered total. PrezzReali does this comparison automatically and ranks by verified delivered cost to Malta.',
  },
];

const AmazonMaltaShopping = () => {
  useEffect(() => {
    const faqSchema = generateFAQSchema(faqs);
    const script = document.createElement('script');
    script.type = 'application/ld+json';
    script.textContent = JSON.stringify(faqSchema);
    document.head.appendChild(script);

    return () => {
      script.remove();
    };
  }, []);

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <SEOHead
        title="Amazon Malta Shopping Guide — Compare EU Prices & Delivery"
        description="A practical guide to shopping on Amazon from Malta: which marketplaces ship, delivery times, VAT, and how to find the best delivered price."
        canonicalUrl="https://prezzreali.mt/amazon-malta-shopping"
      />

      <Header />

      <main id="main-content" tabIndex={-1} className="flex-1 py-12">
        <div className="container max-w-4xl">
          <h1 className="text-3xl md:text-4xl font-bold text-foreground mb-4">
            Shopping on Amazon from Malta — Everything You Need to Know
          </h1>
          <p className="text-xl text-muted-foreground mb-12">
            Which marketplaces ship, how long delivery takes, how VAT works, and how to
            find the real delivered price.
          </p>

          <section className="mb-12">
            <h2 className="text-2xl font-semibold mb-6 flex items-center gap-2">
              <Globe2 className="h-6 w-6 text-primary" />
              Which Amazon marketplaces ship to Malta
            </h2>
            <div className="grid sm:grid-cols-2 gap-4">
              <div className="flex items-start gap-3 p-4 bg-success/10 rounded-lg border border-success/20">
                <CheckCircle2 className="h-5 w-5 text-success mt-0.5" />
                <div>
                  <p className="font-medium">🇩🇪 Amazon.de (Germany)</p>
                  <p className="text-sm text-muted-foreground">
                    Widest selection. Reasonable shipping for most items.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3 p-4 bg-success/10 rounded-lg border border-success/20">
                <CheckCircle2 className="h-5 w-5 text-success mt-0.5" />
                <div>
                  <p className="font-medium">🇮🇹 Amazon.it (Italy)</p>
                  <p className="text-sm text-muted-foreground">
                    Often the fastest delivery to Malta. Good for everyday items.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3 p-4 bg-success/10 rounded-lg border border-success/20">
                <CheckCircle2 className="h-5 w-5 text-success mt-0.5" />
                <div>
                  <p className="font-medium">🇫🇷 Amazon.fr (France)</p>
                  <p className="text-sm text-muted-foreground">
                    Competitive on certain categories. Shipping varies by seller.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3 p-4 bg-success/10 rounded-lg border border-success/20">
                <CheckCircle2 className="h-5 w-5 text-success mt-0.5" />
                <div>
                  <p className="font-medium">🇪🇸 Amazon.es (Spain)</p>
                  <p className="text-sm text-muted-foreground">
                    Useful for Spanish-market exclusives. Delivery times can be longer.
                  </p>
                </div>
              </div>
            </div>
            <p className="mt-4 text-sm text-muted-foreground">
              For a detailed marketplace-by-marketplace breakdown, see our{' '}
              <Link to="/amazon-delivery-malta" className="text-primary hover:underline">
                Amazon delivery to Malta guide
              </Link>
              .
            </p>
          </section>

          <section className="mb-12">
            <h2 className="text-2xl font-semibold mb-4 flex items-center gap-2">
              <Truck className="h-6 w-6 text-primary" />
              Typical delivery times
            </h2>
            <p className="text-muted-foreground mb-4">
              Delivery to Malta usually takes 4–10 working days from Amazon EU
              marketplaces. The exact time depends on:
            </p>
            <ul className="list-disc list-inside space-y-2 text-muted-foreground">
              <li>Whether the item is sold and shipped by Amazon directly</li>
              <li>The marketplace (Italy is usually fastest, Spain often slowest)</li>
              <li>Item size and weight</li>
              <li>Whether the seller offers expedited international shipping</li>
            </ul>
          </section>

          <section className="mb-12">
            <h2 className="text-2xl font-semibold mb-4 flex items-center gap-2">
              <Receipt className="h-6 w-6 text-primary" />
              How VAT works for Malta
            </h2>
            <div className="prose prose-lg text-muted-foreground">
              <p>
                Malta is part of the EU single market. For purchases from Amazon EU
                marketplaces, VAT is included in the displayed price under EU
                cross-border VAT rules. You don&apos;t pay additional VAT at customs.
              </p>
              <p>
                For third-party marketplace sellers, VAT handling can occasionally differ.
                Always check the final order summary before paying — the total shown at
                checkout is what you actually owe.
              </p>
            </div>
          </section>

          <section className="mb-12">
            <h2 className="text-2xl font-semibold mb-4 flex items-center gap-2">
              <Coins className="h-6 w-6 text-primary" />
              Why prices differ across marketplaces
            </h2>
            <div className="prose prose-lg text-muted-foreground">
              <p>
                Each Amazon marketplace operates independently. Different sellers, stock
                levels, promotions and shipping policies mean the same product can be
                €20 cheaper on one marketplace and €15 more expensive to ship from there.
              </p>
              <p>
                That&apos;s why comparing the delivered total matters more than comparing
                the list price.
              </p>
            </div>
          </section>

          <section className="mb-12">
            <h2 className="text-2xl font-semibold mb-4 flex items-center gap-2">
              <Calculator className="h-6 w-6 text-primary" />
              How to get the best total price
            </h2>
            <ol className="list-decimal list-inside space-y-3 text-muted-foreground">
              <li>
                Always compare item price <strong>plus</strong> shipping to Malta. The
                cheapest list price is rarely the cheapest delivered total.
              </li>
              <li>
                Prefer items sold and shipped by Amazon directly — they are more likely
                to deliver to Malta and have transparent shipping costs.
              </li>
              <li>
                Set your Malta address before browsing. Amazon will filter out items that
                don&apos;t ship to Malta.
              </li>
              <li>
                Use a tool that compares all four EU marketplaces at once so you don&apos;t
                have to flip between tabs.
              </li>
            </ol>
            <div className="mt-6">
              <Button asChild className="gap-2">
                <Link to="/compare">
                  Compare prices on Amazon EU <ArrowRight className="h-4 w-4" />
                </Link>
              </Button>
            </div>
          </section>

          <section className="mb-12">
            <h2 className="text-2xl font-semibold mb-6">Frequently Asked Questions</h2>
            <div className="space-y-6">
              {faqs.map((faq) => (
                <div key={faq.question} className="border-b pb-6 last:border-0">
                  <h3 className="font-semibold text-lg mb-2">{faq.question}</h3>
                  <p className="text-muted-foreground">{faq.answer}</p>
                </div>
              ))}
            </div>
          </section>

          <section className="text-center p-8 bg-primary/5 rounded-lg border border-primary/20">
            <h2 className="text-2xl font-bold mb-4">
              Skip the four-tab hunt
            </h2>
            <p className="text-muted-foreground mb-6 max-w-lg mx-auto">
              PrezzReali checks Amazon DE, IT, FR and ES at once and shows the delivered
              total to Malta — not just the list price.
            </p>
            <Button asChild size="lg" className="gap-2">
              <Link to="/compare">
                Compare prices now <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
            <p className="mt-4 text-sm text-muted-foreground">
              Learn more about our methodology in{' '}
              <Link to="/how-it-works" className="text-primary hover:underline">
                how it works
              </Link>
              .
            </p>
          </section>
        </div>
      </main>

      <Footer />
    </div>
  );
};

export default AmazonMaltaShopping;
