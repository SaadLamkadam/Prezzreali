/**
 * Amazon Cheapest Prices Malta - SEO Landing Page
 * 
 * Targets transactional keywords:
 * - "cheapest amazon malta"
 * - "best amazon prices malta"
 * - "amazon discount malta"
 */

import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SEOHead } from '@/components/SEOHead';
import { SearchBar } from '@/components/SearchBar';
import { Link, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { TrendingDown, Check, ArrowRight, Euro, Truck, Shield } from 'lucide-react';

const AmazonCheapestMalta = () => {
  const navigate = useNavigate();

  const handleSearch = (query: string) => {
    navigate(`/compare?q=${encodeURIComponent(query)}`);
  };

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <SEOHead
        title="Cheapest Amazon Prices for Malta (2026) | Compare & Save"
        description="Find the lowest Amazon prices that actually deliver to Malta. Compare DE, IT, FR, and ES marketplaces with real shipping costs included."
        canonicalUrl="https://prezzreali.mt/amazon-cheapest-malta"
      />
      <Header />
      
      <main id="main-content" tabIndex={-1} className="flex-1">
        {/* Hero Section */}
        <section className="py-16 bg-gradient-to-b from-primary/5 to-background">
          <div className="container max-w-4xl text-center">
            <Badge variant="secondary" className="mb-4">
              <TrendingDown className="h-3 w-3 mr-1" />
              Real Savings for Malta
            </Badge>
            <h1 className="text-4xl md:text-5xl font-bold text-foreground mb-4">
              Find the <span className="text-primary">Cheapest Amazon Prices</span> That Ship to Malta
            </h1>
            <p className="text-xl text-muted-foreground mb-8">
              Same product, different prices across EU Amazon stores. 
              We show you the lowest total price with shipping to Malta.
            </p>
            
            <div className="max-w-2xl mx-auto">
              <SearchBar 
                onSearch={handleSearch}
                placeholder="Search any product (e.g., MacBook Pro, AirPods, PS5...)"
                className="shadow-lg"
              />
            </div>
          </div>
        </section>

        {/* Value Props */}
        <section className="py-12 border-y">
          <div className="container">
            <div className="grid md:grid-cols-3 gap-8">
              <div className="text-center">
                <div className="w-12 h-12 bg-primary/10 rounded-full flex items-center justify-center mx-auto mb-4">
                  <Euro className="h-6 w-6 text-primary" />
                </div>
                <h3 className="font-semibold mb-2">Total Price Comparison</h3>
                <p className="text-sm text-muted-foreground">
                  Product + shipping + any fees. No hidden costs, no surprises.
                </p>
              </div>
              <div className="text-center">
                <div className="w-12 h-12 bg-primary/10 rounded-full flex items-center justify-center mx-auto mb-4">
                  <Truck className="h-6 w-6 text-primary" />
                </div>
                <h3 className="font-semibold mb-2">Malta Delivery Verified</h3>
                <p className="text-sm text-muted-foreground">
                  We only show prices from stores that actually ship to Malta.
                </p>
              </div>
              <div className="text-center">
                <div className="w-12 h-12 bg-primary/10 rounded-full flex items-center justify-center mx-auto mb-4">
                  <Shield className="h-6 w-6 text-primary" />
                </div>
                <h3 className="font-semibold mb-2">Real-Time Availability</h3>
                <p className="text-sm text-muted-foreground">
                  Prices and stock checked regularly. No outdated deals.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Why Prices Differ */}
        <section className="py-16">
          <div className="container max-w-4xl">
            <h2 className="text-3xl font-bold text-center mb-8">
              Why Amazon Prices Differ by Country
            </h2>
            
            <div className="space-y-6">
              <Card>
                <CardContent className="p-6">
                  <h3 className="font-semibold text-lg mb-2">Local Market Pricing</h3>
                  <p className="text-muted-foreground">
                    Amazon sets different prices based on local competition, purchasing power, and demand. 
                    A laptop might be €50 cheaper on amazon.de than amazon.it.
                  </p>
                </CardContent>
              </Card>
              
              <Card>
                <CardContent className="p-6">
                  <h3 className="font-semibold text-lg mb-2">Shipping Costs Vary</h3>
                  <p className="text-muted-foreground">
                    Italy is geographically closest to Malta, but Germany often has better shipping deals. 
                    France and Spain fall in between. We calculate the real total for each.
                  </p>
                </CardContent>
              </Card>
              
              <Card>
                <CardContent className="p-6">
                  <h3 className="font-semibold text-lg mb-2">Flash Sales & Promotions</h3>
                  <p className="text-muted-foreground">
                    Different countries have different sales events. Prime Day discounts, local holidays, 
                    and clearance sales mean prices can swing 20-30% on any given day.
                  </p>
                </CardContent>
              </Card>
            </div>
          </div>
        </section>

        {/* How It Works */}
        <section className="py-16 bg-muted/30">
          <div className="container max-w-4xl">
            <h2 className="text-3xl font-bold text-center mb-12">
              How to Find the Cheapest Price
            </h2>
            
            <div className="grid md:grid-cols-3 gap-8">
              <div className="text-center">
                <div className="w-10 h-10 bg-primary text-primary-foreground rounded-full flex items-center justify-center mx-auto mb-4 font-bold">
                  1
                </div>
                <h3 className="font-semibold mb-2">Search Your Product</h3>
                <p className="text-sm text-muted-foreground">
                  Enter the product name or paste an Amazon URL directly
                </p>
              </div>
              <div className="text-center">
                <div className="w-10 h-10 bg-primary text-primary-foreground rounded-full flex items-center justify-center mx-auto mb-4 font-bold">
                  2
                </div>
                <h3 className="font-semibold mb-2">Compare All Stores</h3>
                <p className="text-sm text-muted-foreground">
                  See prices from Amazon DE, IT, FR, and ES with Malta shipping
                </p>
              </div>
              <div className="text-center">
                <div className="w-10 h-10 bg-primary text-primary-foreground rounded-full flex items-center justify-center mx-auto mb-4 font-bold">
                  3
                </div>
                <h3 className="font-semibold mb-2">Buy from Best Deal</h3>
                <p className="text-sm text-muted-foreground">
                  Click through to the cheapest option that delivers to Malta
                </p>
              </div>
            </div>

            <div className="text-center mt-12">
              <Button asChild size="lg">
                <Link to="/compare">
                  Start Comparing <ArrowRight className="ml-2 h-4 w-4" />
                </Link>
              </Button>
            </div>
          </div>
        </section>

        {/* FAQ Schema */}
        <section className="py-16">
          <div className="container max-w-3xl">
            <h2 className="text-3xl font-bold text-center mb-8">
              Frequently Asked Questions
            </h2>
            
            <div className="space-y-6">
              <div>
                <h3 className="font-semibold text-lg mb-2">
                  Which Amazon marketplace is cheapest for Malta?
                </h3>
                <p className="text-muted-foreground">
                  It varies by product. Generally, Amazon Germany (amazon.de) and Amazon Italy (amazon.it)
                  offer the best combination of price and shipping for Malta. We compare all 4 EU stores
                  to find the best deal for each specific product.
                </p>
              </div>
              
              <div>
                <h3 className="font-semibold text-lg mb-2">
                  Do I pay customs fees ordering from Amazon to Malta?
                </h3>
                <p className="text-muted-foreground">
                  From EU Amazon stores (DE, IT, FR, ES) – no customs fees, VAT is included in the price.
                </p>
              </div>
              
              <div>
                <h3 className="font-semibold text-lg mb-2">
                  How much can I save by comparing prices?
                </h3>
                <p className="text-muted-foreground">
                  Typical savings range from €10-50 on electronics, sometimes more. For high-value items 
                  like laptops or phones, comparing across marketplaces can save €100+.
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
};

export default AmazonCheapestMalta;
