import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { SEOHead } from '@/components/SEOHead';

const PrivacyPolicy = () => {
  return (
    <div className="min-h-screen flex flex-col bg-background">
      <SEOHead
        title="Privacy Policy | PrezzReali"
        description="How PrezzReali collects, uses, and protects your personal data under GDPR."
        canonicalUrl="https://prezzreali.mt/privacy"
      />

      <Header />

      <main id="main-content" tabIndex={-1} className="flex-1 py-12">
        <div className="container max-w-3xl">
          <h1 className="text-3xl md:text-4xl font-bold text-foreground mb-2">
            Privacy Policy
          </h1>
          <p className="text-sm text-muted-foreground mb-10">
            Last updated: May 2026
          </p>

          <section className="mb-10 prose prose-lg text-muted-foreground max-w-none">
            <h2 className="text-2xl font-semibold text-foreground mb-3">Data Controller</h2>
            <p>
              PrezzReali is operated by Saad Lamkadam, based in Malta. The controller is
              responsible for the personal data described in this policy. For data-protection
              requests, email{' '}
              <a href="mailto:dpo@prezzreali.mt" className="underline text-foreground">dpo@prezzreali.mt</a>{' '}
              or use the{' '}
              <a href="/contact" className="underline text-foreground">contact page</a>.
            </p>
          </section>

          <section className="mb-10 prose prose-lg text-muted-foreground max-w-none">
            <h2 className="text-2xl font-semibold text-foreground mb-3">What Data We Collect</h2>
            <ul>
              <li>
                <strong>Search queries</strong> — anonymous. We log the text of searches to
                improve catalog coverage and detect errors. Queries are not linked to an
                individual user.
              </li>
              <li>
                <strong>Click events</strong> — anonymous. We record clicks on outbound
                affiliate links to measure usefulness. No personal identifier is attached.
              </li>
              <li>
                <strong>Email addresses</strong> — only when you explicitly opt in to price
                alerts. Used solely to send the alerts you requested.
              </li>
              <li>
                <strong>Payment data</strong> — handled by Stripe when you donate or pay.
                PrezzReali does not store payment card data. See Stripe's privacy policy
                for details of their processing.
              </li>
            </ul>
          </section>

          <section className="mb-10 prose prose-lg text-muted-foreground max-w-none">
            <h2 className="text-2xl font-semibold text-foreground mb-3">Legal Basis for Processing</h2>
            <ul>
              <li>
                <strong>Legitimate interest</strong> — anonymous analytics on search and
                click events to operate and improve the service.
              </li>
              <li>
                <strong>Consent</strong> — email addresses for price alerts. You can withdraw
                consent at any time by unsubscribing.
              </li>
              <li>
                <strong>Contract performance</strong> — Stripe processing when you make a
                payment or donation.
              </li>
            </ul>
          </section>

          <section className="mb-10 prose prose-lg text-muted-foreground max-w-none">
            <h2 className="text-2xl font-semibold text-foreground mb-3">Data Processors</h2>
            <p>We rely on the following processors. Each is contractually bound by GDPR-compatible terms.</p>
            <ul>
              <li><strong>Railway</strong> — application hosting.</li>
              <li><strong>MongoDB Atlas</strong> — database storage.</li>
              <li><strong>Vercel</strong> — frontend CDN and edge delivery.</li>
              <li><strong>Stripe</strong> — payment processing.</li>
              <li><strong>Sentry</strong> — error tracking (no personal identifiers attached).</li>
              <li><strong>Umami Cloud</strong> — privacy-friendly analytics. No cookies, no personal data, no cross-site tracking. Hosted in the EU.</li>
              <li><strong>Forward Email</strong> — email forwarding for our custom domain addresses (e.g. dpo@prezzreali.mt). Messages pass through Forward Email in transit; they are not stored on their servers.</li>
            </ul>
          </section>

          <section className="mb-10 prose prose-lg text-muted-foreground max-w-none">
            <h2 className="text-2xl font-semibold text-foreground mb-3">Retention</h2>
            <ul>
              <li>Search and click logs: 90 days, then deleted.</li>
              <li>Email addresses for alerts: kept until you unsubscribe.</li>
              <li>Payment records: retained by Stripe as required by financial regulation.</li>
            </ul>
          </section>

          <section className="mb-10 prose prose-lg text-muted-foreground max-w-none">
            <h2 className="text-2xl font-semibold text-foreground mb-3">Your Rights Under GDPR</h2>
            <p>You have the right to:</p>
            <ul>
              <li>Access the personal data we hold about you.</li>
              <li>Request correction of inaccurate data.</li>
              <li>Request erasure of your data.</li>
              <li>Receive your data in a portable format.</li>
              <li>Object to processing based on legitimate interest.</li>
              <li>Withdraw consent for price alerts at any time.</li>
            </ul>
            <p>
              To exercise any of these rights, email{' '}
              <a href="mailto:dpo@prezzreali.mt" className="underline text-foreground">dpo@prezzreali.mt</a>{' '}
              or use the{' '}
              <a href="/contact" className="underline text-foreground">contact page</a>. You
              also have the right to lodge a complaint with the Office of the Information
              and Data Protection Commissioner of Malta (IDPC).
            </p>
          </section>

          <section className="mb-10 prose prose-lg text-muted-foreground max-w-none">
            <h2 className="text-2xl font-semibold text-foreground mb-3">Cookies</h2>
            <p>
              PrezzReali does not use marketing or tracking cookies. The only cookies set
              are functional cookies placed by Stripe during a payment flow, and only when
              you initiate a donation or purchase. Umami analytics is cookie-free.
            </p>
          </section>

          <section className="mb-10 prose prose-lg text-muted-foreground max-w-none">
            <h2 className="text-2xl font-semibold text-foreground mb-3">Changes to This Policy</h2>
            <p>
              We may update this policy. Material changes will be reflected in the "Last
              updated" date above. Continued use of the service after a change indicates
              acceptance of the revised policy.
            </p>
          </section>
        </div>
      </main>

      <Footer />
    </div>
  );
};

export default PrivacyPolicy;
