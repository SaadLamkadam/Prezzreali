/**
 * How It Works - SEO Editorial Page
 * 
 * This page explains our methodology and captures long-tail search traffic.
 * Key for E-E-A-T (Experience, Expertise, Authority, Trust).
 */

import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SEOHead } from '@/components/SEOHead';
import { generateFAQSchema } from '@/lib/seo';
import { useEffect } from 'react';
import { 
  Search, 
  Globe2, 
  Truck, 
  CheckCircle2, 
  XCircle, 
  AlertTriangle,
  ShieldCheck,
  BadgeEuro
} from 'lucide-react';

const faqs = [
  {
    question: 'Why do Amazon prices differ between countries?',
    answer: 'Each Amazon marketplace (Germany, Italy, France, Spain) operates independently with different sellers, stock levels, and pricing. A product might be €50 cheaper in Germany but cost €30 to ship to Malta, making the total price higher than buying from Italy with €5 shipping.',
  },
  {
    question: 'Why do some Amazon marketplaces not ship to Malta?',
    answer: 'Some sellers on Amazon EU marketplaces choose not to offer international shipping or restrict delivery to specific countries. We clearly mark these products as "Not shipping to Malta" so you don\'t waste time.',
  },
  {
    question: 'How do you calculate the total price?',
    answer: 'We add the product price plus the shipping cost to Malta. We only rank products where both components are clearly available. If shipping cost is unknown or the product cannot be delivered, we do not include it in our price ranking.',
  },
  {
    question: 'Why show products that cannot be delivered to Malta?',
    answer: 'Transparency. You might see a great price on one marketplace and wonder why we didn\'t include it. By showing it as "Not shipping to Malta", you understand the full picture and won\'t feel like we\'re hiding options.',
  },
  {
    question: 'Do you earn money from this?',
    answer: 'Yes, we use Amazon affiliate links. When you click through and purchase, we earn a small commission at no extra cost to you. This is standard practice and is how we fund the service. We never let affiliate rates influence which marketplace we recommend—the cheapest deliverable option always wins.',
  },
  {
    question: 'Do you accept paid placement or sponsored rankings?',
    answer: 'No. Marketplaces are ranked purely by total delivered cost to Malta — the cheapest verified total wins, regardless of which marketplace pays the higher affiliate commission. Featured deals are selected by largest verified savings (≥ €5) across confirmed Malta-deliverable offers. We do not accept money to rank, feature, or hide products. Our affiliate tag is mt010203-21 (verifiable in any outbound link); commission rates are set by Amazon, not by us.',
  },
  {
    question: 'How often are prices updated?',
    answer: 'We check prices regularly, but Amazon prices can change multiple times per day. The prices shown are indicative—always verify the final price on Amazon before purchasing.',
  },
];

const HowItWorks = () => {
  useEffect(() => {
    // Add FAQ schema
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
        title="How Amazon Delivery to Malta Works | PrezzReali"
        description="Learn why Amazon prices differ between countries, which marketplaces ship to Malta, and how we find you the best real delivered price."
        canonicalUrl="https://prezzreali.mt/how-it-works"
      />
      
      <Header />
      
      <main id="main-content" tabIndex={-1} className="flex-1 py-12">
        <div className="container max-w-4xl">
          {/* Hero */}
          <h1 className="text-3xl md:text-4xl font-bold text-foreground mb-4">
            How Amazon Delivery to Malta Really Works
          </h1>
          <p className="text-xl text-muted-foreground mb-12">
            The truth about Amazon prices, shipping, and why the "cheapest" option 
            isn't always what it seems.
          </p>

          {/* The Problem */}
          <section className="mb-12">
            <h2 className="text-2xl font-semibold mb-4 flex items-center gap-2">
              <AlertTriangle className="h-6 w-6 text-warning" />
              The Problem with Amazon Shopping from Malta
            </h2>
            <div className="prose prose-lg text-muted-foreground">
              <p>
                Malta doesn't have its own Amazon marketplace. This means you need to shop
                from nearby countries: Germany, Italy, France, or Spain.
              </p>
              <p>
                Each marketplace has different prices, different shipping costs, and 
                different policies about delivering to Malta. What looks like a bargain 
                on one site might end up costing more when you add shipping—or might not 
                ship to Malta at all.
              </p>
              <p>
                <strong>The result?</strong> You spend hours comparing prices across 4
                different Amazon websites, only to discover at checkout that your item
                won't be delivered.
              </p>
            </div>
          </section>

          {/* Our Solution */}
          <section className="mb-12">
            <h2 className="text-2xl font-semibold mb-6 flex items-center gap-2">
              <ShieldCheck className="h-6 w-6 text-success" />
              How PrezzReali Solves This
            </h2>
            
            <div className="grid gap-6">
              <div className="flex gap-4 p-6 bg-card rounded-lg border">
                <div className="flex-shrink-0">
                  <Search className="h-8 w-8 text-primary" />
                </div>
                <div>
                  <h3 className="font-semibold text-lg mb-2">1. You Search Once</h3>
                  <p className="text-muted-foreground">
                    Enter a product name or paste an Amazon link. We do the rest.
                  </p>
                </div>
              </div>

              <div className="flex gap-4 p-6 bg-card rounded-lg border">
                <div className="flex-shrink-0">
                  <Globe2 className="h-8 w-8 text-primary" />
                </div>
                <div>
                  <h3 className="font-semibold text-lg mb-2">2. We Check 4 Marketplaces</h3>
                  <p className="text-muted-foreground">
                    Amazon Germany, Italy, France, and Spain—all checked simultaneously
                    with Malta as the delivery destination.
                  </p>
                </div>
              </div>

              <div className="flex gap-4 p-6 bg-card rounded-lg border">
                <div className="flex-shrink-0">
                  <Truck className="h-8 w-8 text-primary" />
                </div>
                <div>
                  <h3 className="font-semibold text-lg mb-2">3. We Calculate Real Costs</h3>
                  <p className="text-muted-foreground">
                    Product price + shipping to Malta = the actual price you'll pay. 
                    No surprises at checkout.
                  </p>
                </div>
              </div>

              <div className="flex gap-4 p-6 bg-card rounded-lg border">
                <div className="flex-shrink-0">
                  <BadgeEuro className="h-8 w-8 text-success" />
                </div>
                <div>
                  <h3 className="font-semibold text-lg mb-2">4. You See the Best Deal First</h3>
                  <p className="text-muted-foreground">
                    Sorted by total delivered price. The cheapest option that actually 
                    ships to Malta is always highlighted.
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* Availability States */}
          <section className="mb-12">
            <h2 className="text-2xl font-semibold mb-6">
              Understanding Availability Status
            </h2>
            
            <div className="space-y-4">
              <div className="flex items-start gap-3 p-4 bg-success/10 rounded-lg border border-success/20">
                <CheckCircle2 className="h-5 w-5 text-success mt-0.5" />
                <div>
                  <p className="font-medium text-success">Available</p>
                  <p className="text-sm text-muted-foreground">
                    In stock and ships to Malta. This is what you want.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3 p-4 bg-warning/10 rounded-lg border border-warning/20">
                <AlertTriangle className="h-5 w-5 text-warning mt-0.5" />
                <div>
                  <p className="font-medium text-warning">Restricted</p>
                  <p className="text-sm text-muted-foreground">
                    Limited availability. May have longer shipping times or limited stock.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3 p-4 bg-muted rounded-lg border">
                <XCircle className="h-5 w-5 text-muted-foreground mt-0.5" />
                <div>
                  <p className="font-medium">Not Shipping to Malta</p>
                  <p className="text-sm text-muted-foreground">
                    In stock but won't deliver here. Shown for transparency only.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3 p-4 bg-muted rounded-lg border">
                <XCircle className="h-5 w-5 text-muted-foreground mt-0.5" />
                <div>
                  <p className="font-medium">Unavailable</p>
                  <p className="text-sm text-muted-foreground">
                    Currently out of stock on Amazon.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-3 p-4 bg-muted rounded-lg border">
                <XCircle className="h-5 w-5 text-muted-foreground mt-0.5" />
                <div>
                  <p className="font-medium">Not Listed</p>
                  <p className="text-sm text-muted-foreground">
                    This product doesn't exist on this Amazon marketplace.
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* FAQ */}
          <section className="mb-12">
            <h2 className="text-2xl font-semibold mb-6">
              Frequently Asked Questions
            </h2>
            
            <div className="space-y-6">
              {faqs.map((faq, index) => (
                <div key={index} className="border-b pb-6 last:border-0">
                  <h3 className="font-semibold text-lg mb-2">{faq.question}</h3>
                  <p className="text-muted-foreground">{faq.answer}</p>
                </div>
              ))}
            </div>
          </section>

          {/* Affiliate Disclosure */}
          <section className="p-6 bg-muted/50 rounded-lg border">
            <h2 className="text-lg font-semibold mb-2">Affiliate Disclosure</h2>
            <p className="text-sm text-muted-foreground">
              PrezzReali is a participant in the Amazon Associates Program. When you 
              click our links and make a purchase, we may earn a commission at no 
              additional cost to you. This helps us maintain the service and keep it 
              free for users. We always recommend the cheapest delivered option 
              regardless of affiliate rates.
            </p>
          </section>
        </div>
      </main>

      <Footer />
    </div>
  );
};

export default HowItWorks;
