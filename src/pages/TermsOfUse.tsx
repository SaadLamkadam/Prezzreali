import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SEOHead } from '@/components/SEOHead';

const TermsOfUse = () => {
  return (
    <div className="min-h-screen flex flex-col bg-background">
      <SEOHead
        title="Terms of Use | PrezzReali"
        description="Terms governing your use of PrezzReali, an Amazon EU price comparison tool for Malta buyers."
        canonicalUrl="https://prezzreali.mt/terms"
      />

      <Header />

      <main id="main-content" tabIndex={-1} className="flex-1 py-12">
        <div className="container max-w-3xl">
          <h1 className="text-3xl md:text-4xl font-bold text-foreground mb-2">
            Terms of Use
          </h1>
          <p className="text-sm text-muted-foreground mb-10">
            Last updated: May 2026
          </p>

          <section className="mb-10 prose prose-lg text-muted-foreground max-w-none">
            <h2 className="text-2xl font-semibold text-foreground mb-3">What PrezzReali Is</h2>
            <p>
              PrezzReali is a price comparison service for Amazon EU marketplaces (Germany,
              Italy, France, Spain), operated for buyers in Malta. We are an information
              service. We are not a retailer. We do not sell, ship, or handle any product
              listed on the site.
            </p>
          </section>

          <section className="mb-10 prose prose-lg text-muted-foreground max-w-none">
            <h2 className="text-2xl font-semibold text-foreground mb-3">Affiliate Disclosure</h2>
            <p>
              PrezzReali earns a commission when you click through to Amazon and make a
              purchase. This does not affect the prices shown or our rankings. Rankings are
              determined by total delivered price to Malta, not by commission rate. See the{' '}
              <a href="/affiliate-disclosure" className="underline text-foreground">Affiliate Disclosure</a>{' '}
              for details.
            </p>
          </section>

          <section className="mb-10 prose prose-lg text-muted-foreground max-w-none">
            <h2 className="text-2xl font-semibold text-foreground mb-3">Data Accuracy</h2>
            <p>
              Prices are checked periodically and may change at any time. We do not
              guarantee prices shown on PrezzReali are current at the time of your purchase.
              Always verify the final price, shipping cost, and delivery date on Amazon
              before completing a purchase.
            </p>
          </section>

          <section className="mb-10 prose prose-lg text-muted-foreground max-w-none">
            <h2 className="text-2xl font-semibold text-foreground mb-3">Limitation of Liability</h2>
            <p>
              PrezzReali is provided as an information service. We are not responsible for
              transactions made on Amazon, including but not limited to pricing errors,
              shipping delays, product defects, customs duties, or disputes between you
              and Amazon or its sellers. Your purchase contract is exclusively between you
              and the seller on Amazon.
            </p>
            <p>
              To the maximum extent permitted by law, PrezzReali is provided "as is"
              without warranty of any kind.
            </p>
          </section>

          <section className="mb-10 prose prose-lg text-muted-foreground max-w-none">
            <h2 className="text-2xl font-semibold text-foreground mb-3">Acceptable Use</h2>
            <p>You agree not to:</p>
            <ul>
              <li>Scrape, crawl, or otherwise extract data from PrezzReali by automated means.</li>
              <li>Use PrezzReali to harm, harass, or defraud others.</li>
              <li>Attempt to bypass rate limits or access controls.</li>
              <li>Reverse-engineer the service or its data pipeline.</li>
            </ul>
          </section>

          <section className="mb-10 prose prose-lg text-muted-foreground max-w-none">
            <h2 className="text-2xl font-semibold text-foreground mb-3">Intellectual Property</h2>
            <p>
              Product names, images, and trademarks belong to their respective owners.
              Amazon and its marketplace logos are trademarks of Amazon.com, Inc. or its
              affiliates. PrezzReali is not affiliated with or endorsed by Amazon beyond
              the standard Amazon EU Associates Programme.
            </p>
          </section>

          <section className="mb-10 prose prose-lg text-muted-foreground max-w-none">
            <h2 className="text-2xl font-semibold text-foreground mb-3">Governing Law</h2>
            <p>
              These terms are governed by the laws of Malta. Any dispute arising from your
              use of PrezzReali falls under the exclusive jurisdiction of the courts of
              Malta.
            </p>
          </section>

          <section className="mb-10 prose prose-lg text-muted-foreground max-w-none">
            <h2 className="text-2xl font-semibold text-foreground mb-3">Contact</h2>
            <p>
              Questions about these terms? Email{' '}
              <a href="mailto:legal@prezzreali.mt" className="underline text-foreground">legal@prezzreali.mt</a>{' '}
              or use the{' '}
              <a href="/contact" className="underline text-foreground">contact page</a>.
            </p>
          </section>
        </div>
      </main>

      <Footer />
    </div>
  );
};

export default TermsOfUse;
