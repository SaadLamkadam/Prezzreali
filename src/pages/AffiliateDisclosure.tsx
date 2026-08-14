import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SEOHead } from '@/components/SEOHead';

const AffiliateDisclosure = () => {
  return (
    <div className="min-h-screen flex flex-col bg-background">
      <SEOHead
        title="Affiliate Disclosure | PrezzReali"
        description="PrezzReali participates in the Amazon EU Associates Programme. How affiliate commissions work, and why they do not affect rankings."
        canonicalUrl="https://prezzreali.mt/affiliate-disclosure"
      />

      <Header />

      <main id="main-content" tabIndex={-1} className="flex-1 py-12">
        <div className="container max-w-3xl">
          <h1 className="text-3xl md:text-4xl font-bold text-foreground mb-2">
            Affiliate Disclosure
          </h1>
          <p className="text-sm text-muted-foreground mb-10">
            Last updated: May 2026
          </p>

          <section className="mb-8 prose prose-lg text-muted-foreground max-w-none">
            <p>
              PrezzReali is a participant in the Amazon EU Associates Programme, an
              affiliate advertising programme designed to provide a means for sites to earn
              advertising fees by advertising and linking to Amazon.
            </p>
          </section>

          <section className="mb-8 prose prose-lg text-muted-foreground max-w-none">
            <h2 className="text-2xl font-semibold text-foreground mb-3">How Commissions Work</h2>
            <p>
              When you click an outbound link from PrezzReali to Amazon and complete a
              qualifying purchase, we earn a small commission from Amazon at no extra cost
              to you. The price you pay on Amazon is identical whether you arrive via
              PrezzReali or directly.
            </p>
          </section>

          <section className="mb-8 prose prose-lg text-muted-foreground max-w-none">
            <h2 className="text-2xl font-semibold text-foreground mb-3">Why This Does Not Affect Rankings</h2>
            <p>
              Marketplaces are ranked by total delivered price to Malta — the cheapest
              verified total wins, regardless of which marketplace pays the higher
              commission rate. We do not accept money to rank, feature, or hide products.
              Commission rates are set by Amazon, not by us.
            </p>
            <p>
              Our affiliate tag is <strong>mt010203-21</strong> and is verifiable in any
              outbound link from the site.
            </p>
          </section>

          <section className="mb-8 prose prose-lg text-muted-foreground max-w-none">
            <h2 className="text-2xl font-semibold text-foreground mb-3">More Information</h2>
            <p>
              See our <a href="/terms" className="underline text-foreground">Terms of Use</a>{' '}
              for the full conditions governing your use of PrezzReali.
            </p>
          </section>
        </div>
      </main>

      <Footer />
    </div>
  );
};

export default AffiliateDisclosure;
