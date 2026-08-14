/**
 * About - SEO content page
 *
 * Explains what PrezzReali is, why it exists, and that it's built in Malta.
 */

import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SEOHead } from '@/components/SEOHead';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Globe2, Search, MapPin, ShieldCheck, ArrowRight } from 'lucide-react';

const About = () => {
  return (
    <div className="min-h-screen flex flex-col bg-background">
      <SEOHead
        title="About PrezzReali — Amazon Price Comparison for Malta"
        description="PrezzReali compares Amazon DE, IT, FR and ES prices with Malta delivery costs. Built in Malta for Malta shoppers."
        canonicalUrl="https://prezzreali.mt/about"
      />

      <Header />

      <main id="main-content" tabIndex={-1} className="flex-1 py-12">
        <div className="container max-w-4xl">
          <h1 className="text-3xl md:text-4xl font-bold text-foreground mb-4">
            About PrezzReali
          </h1>
          <p className="text-xl text-muted-foreground mb-12">
            A price comparison tool built for people in Malta who shop on Amazon EU.
          </p>

          <section className="mb-12">
            <h2 className="text-2xl font-semibold mb-4 flex items-center gap-2">
              <Globe2 className="h-6 w-6 text-primary" />
              Why PrezzReali exists
            </h2>
            <div className="prose prose-lg text-muted-foreground">
              <p>
                Amazon has four EU marketplaces. The same product often has different prices
                and shipping costs across DE, IT, FR, ES. We check all four and show the
                true delivered total.
              </p>
              <p>
                Malta doesn&apos;t have its own Amazon storefront. That makes choosing between
                Amazon Germany, Italy, France and Spain harder than it should be — and the
                cheapest list price on one marketplace can become the most expensive option
                once shipping is applied.
              </p>
            </div>
          </section>

          <section className="mb-12">
            <h2 className="text-2xl font-semibold mb-6 flex items-center gap-2">
              <Search className="h-6 w-6 text-primary" />
              How it works
            </h2>
            <div className="grid gap-4">
              <div className="p-4 bg-card rounded-lg border">
                <p className="font-medium mb-1">1. You search once</p>
                <p className="text-sm text-muted-foreground">
                  Enter a product name or paste an Amazon link. PrezzReali takes it from there.
                </p>
              </div>
              <div className="p-4 bg-card rounded-lg border">
                <p className="font-medium mb-1">2. We check four marketplaces</p>
                <p className="text-sm text-muted-foreground">
                  Amazon.de, Amazon.it, Amazon.fr and Amazon.es, with Malta as the destination.
                </p>
              </div>
              <div className="p-4 bg-card rounded-lg border">
                <p className="font-medium mb-1">3. We rank by delivered price, not list price</p>
                <p className="text-sm text-muted-foreground">
                  A product without confirmed Malta shipping never ranks above one with it.
                </p>
              </div>
            </div>
            <div className="mt-6">
              <Button asChild variant="outline" className="gap-2">
                <Link to="/how-it-works">
                  Read the full methodology <ArrowRight className="h-4 w-4" />
                </Link>
              </Button>
            </div>
          </section>

          <section className="mb-12">
            <h2 className="text-2xl font-semibold mb-4 flex items-center gap-2">
              <MapPin className="h-6 w-6 text-primary" />
              Built in Malta
            </h2>
            <div className="prose prose-lg text-muted-foreground">
              <p>
                PrezzReali is built and operated from Malta. We understand the frustration
                of paying more for the same product just because of where you live — and the
                hours lost flipping between four Amazon tabs trying to figure out which one
                will actually deliver and at what total cost.
              </p>
              <p>
                We use Amazon affiliate links to keep the service free. The ranking is by
                cheapest verified delivered total, not by affiliate commission.
              </p>
            </div>
          </section>

          <section className="mb-12">
            <h2 className="text-2xl font-semibold mb-4 flex items-center gap-2">
              <ShieldCheck className="h-6 w-6 text-primary" />
              Learn more
            </h2>
            <ul className="space-y-2 text-sm">
              <li>
                <Link to="/about/data-quality" className="text-primary hover:underline">
                  Data quality and freshness
                </Link>
              </li>
              <li>
                <Link to="/how-it-works" className="text-primary hover:underline">
                  How it works
                </Link>
              </li>
              <li>
                <Link to="/amazon-delivery-malta" className="text-primary hover:underline">
                  Amazon delivery to Malta
                </Link>
              </li>
              <li>
                <Link to="/contact" className="text-primary hover:underline">
                  Contact us
                </Link>
              </li>
            </ul>
          </section>

          <section className="text-center p-8 bg-primary/5 rounded-lg border border-primary/20">
            <h2 className="text-2xl font-bold mb-4">Try a price comparison</h2>
            <p className="text-muted-foreground mb-6 max-w-lg mx-auto">
              Search a product and see the delivered total across Amazon DE, IT, FR and ES.
            </p>
            <Button asChild size="lg" className="gap-2">
              <Link to="/compare">
                Compare prices <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
          </section>
        </div>
      </main>

      <Footer />
    </div>
  );
};

export default About;
