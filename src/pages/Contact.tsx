import { useMemo, useState } from 'react';
import { SEOHead } from '@/components/SEOHead';
import { CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';
import { Header } from '@/components/Header';
import { Footer } from '@/components/Footer';
import { useLocale } from '@/lib/i18n/LocaleContext';
import type { TranslationKey } from '@/lib/i18n/dictionary';

const SUBJECTS: { value: string; labelKey: TranslationKey }[] = [
  { value: 'general', labelKey: 'contact.subject.general' },
  { value: 'feedback', labelKey: 'contact.subject.feedback' },
  { value: 'bug', labelKey: 'contact.subject.bug' },
  { value: 'partnership', labelKey: 'contact.subject.partnership' },
  { value: 'press', labelKey: 'contact.subject.press' },
  { value: 'other', labelKey: 'contact.subject.other' },
];

type Status = 'idle' | 'sending' | 'success' | 'error';

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined) || '';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function Contact() {
  const { t, locale } = useLocale();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [subject, setSubject] = useState('general');
  const [message, setMessage] = useState('');
  const [website, setWebsite] = useState(''); // honeypot
  const [status, setStatus] = useState<Status>('idle');
  const [errorMessage, setErrorMessage] = useState('');

  // Lightweight math CAPTCHA — generated once per mount.
  // Defends against unsophisticated form spam without requiring a third-party SDK.
  const captcha = useMemo(() => {
    const a = Math.floor(Math.random() * 8) + 2;  // 2..9
    const b = Math.floor(Math.random() * 8) + 2;  // 2..9
    return { a, b, answer: a + b };
  }, []);
  const [captchaInput, setCaptchaInput] = useState('');

  // Form is valid when all required fields pass + captcha answers correctly.
  const isFormValid =
    name.trim().length >= 2 &&
    EMAIL_RE.test(email) &&
    message.trim().length >= 10 &&
    Number(captchaInput) === captcha.answer;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMessage('');

    // Defense in depth — the button is disabled until isFormValid, but in case
    // someone enables it via DevTools, validate again on submit.
    if (name.trim().length < 2 || !EMAIL_RE.test(email) || message.trim().length < 10) {
      setErrorMessage(t('contact.errorValidation'));
      setStatus('error');
      return;
    }
    if (Number(captchaInput) !== captcha.answer) {
      setErrorMessage(t('contact.captcha.error'));
      setStatus('error');
      return;
    }

    setStatus('sending');
    try {
      const res = await fetch(`${API_BASE}/api/contact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          email: email.trim(),
          subject,
          message: message.trim(),
          locale,
          website,
        }),
      });

      if (res.status === 429) {
        setErrorMessage(t('contact.errorRate'));
        setStatus('error');
        return;
      }
      if (!res.ok) {
        setErrorMessage(t('contact.errorGeneric'));
        setStatus('error');
        return;
      }

      setStatus('success');
      setName('');
      setEmail('');
      setSubject('general');
      setMessage('');
      setCaptchaInput('');
    } catch {
      setErrorMessage(t('contact.errorGeneric'));
      setStatus('error');
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <SEOHead
        title="Contact | PrezzReali"
        description="Get in touch with the PrezzReali team. Report a bug, share feedback, or just say hello."
        canonicalUrl="https://prezzreali.mt/contact"
      />
      <Header />

      <main id="main-content" tabIndex={-1} className="flex-1 py-12 lg:py-20 px-4">
        <div className="container max-w-2xl">
          {/* Hero */}
          <div className="mb-12 lg:mb-16">
            <p className="label-eyebrow mb-4">{t('contact.eyebrow')}</p>
            <h1
              className="text-foreground leading-[1.05] mb-6"
              style={{
                fontFamily: 'var(--font-display)',
                fontWeight: 500,
                letterSpacing: '-0.02em',
                fontSize: 'clamp(2rem, 4.5vw, 3.25rem)',
              }}
            >
              {t('contact.title')}
            </h1>
            <p className="text-base text-muted-foreground leading-relaxed max-w-md">
              {t('contact.subtitle')}
            </p>
            <p className="text-sm text-muted-foreground/80 mt-4 max-w-md">
              Prefer email? Write to{' '}
              <a href="mailto:hello@prezzreali.mt" className="underline text-foreground">hello@prezzreali.mt</a>.
              For data-protection requests use{' '}
              <a href="mailto:dpo@prezzreali.mt" className="underline text-foreground">dpo@prezzreali.mt</a>.
            </p>
          </div>

          <hr className="hairline-soft mb-10" />

          {status === 'success' ? (
            <div className="py-8 text-center">
              <div className="inline-flex items-center justify-center w-12 h-12 rounded-full bg-success/15 text-success mb-6">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <h2
                className="text-2xl text-foreground mb-3"
                style={{ fontFamily: 'var(--font-display)', fontWeight: 500 }}
              >
                {t('contact.successTitle')}
              </h2>
              <p className="text-muted-foreground max-w-sm mx-auto">{t('contact.successBody')}</p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-6">
              {/* Honeypot — hidden from real users */}
              <div className="absolute -left-[9999px]" aria-hidden="true">
                <label htmlFor="website">Website</label>
                <input
                  id="website"
                  name="website"
                  type="text"
                  tabIndex={-1}
                  autoComplete="off"
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                />
              </div>

              <div className="grid sm:grid-cols-2 gap-6">
                <div>
                  <label htmlFor="name" className="label-eyebrow-dark block mb-2">
                    {t('contact.form.name')}
                  </label>
                  <input
                    id="name"
                    name="name"
                    type="text"
                    required
                    minLength={2}
                    maxLength={120}
                    placeholder={t('contact.form.namePlaceholder')}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full bg-transparent border-0 border-b border-border/60 focus:border-foreground py-2 text-base text-foreground placeholder:text-muted-foreground focus:outline-none transition-colors"
                  />
                </div>
                <div>
                  <label htmlFor="email" className="label-eyebrow-dark block mb-2">
                    {t('contact.form.email')}
                  </label>
                  <input
                    id="email"
                    name="email"
                    type="email"
                    required
                    placeholder={t('contact.form.emailPlaceholder')}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full bg-transparent border-0 border-b border-border/60 focus:border-foreground py-2 text-base text-foreground placeholder:text-muted-foreground focus:outline-none transition-colors"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="subject" className="label-eyebrow-dark block mb-2">
                  {t('contact.form.subject')}
                </label>
                <select
                  id="subject"
                  name="subject"
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  className="w-full bg-transparent border-0 border-b border-border/60 focus:border-foreground py-2 text-base text-foreground focus:outline-none transition-colors cursor-pointer"
                >
                  {SUBJECTS.map((s) => (
                    <option key={s.value} value={s.value}>
                      {t(s.labelKey)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="message" className="label-eyebrow-dark block mb-2">
                  {t('contact.form.message')}
                </label>
                <textarea
                  id="message"
                  name="message"
                  required
                  minLength={10}
                  maxLength={5000}
                  rows={6}
                  placeholder={t('contact.form.messagePlaceholder')}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  className="w-full bg-transparent border border-border/60 focus:border-foreground rounded-md p-3 text-base text-foreground placeholder:text-muted-foreground focus:outline-none transition-colors resize-y"
                />
              </div>

              {/* Math CAPTCHA — anti-spam, no third-party */}
              <div>
                <label htmlFor="captcha" className="label-eyebrow-dark block mb-2">
                  {t('contact.captcha.label', { a: captcha.a, b: captcha.b })}
                </label>
                <input
                  id="captcha"
                  name="captcha"
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  required
                  placeholder={t('contact.captcha.placeholder')}
                  value={captchaInput}
                  onChange={(e) => setCaptchaInput(e.target.value)}
                  className="w-32 bg-transparent border-0 border-b border-border/60 focus:border-foreground py-2 text-base text-foreground placeholder:text-muted-foreground focus:outline-none transition-colors"
                />
              </div>

              {errorMessage && (
                <div className="flex items-start gap-2 text-sm text-destructive">
                  <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                  <span>{errorMessage}</span>
                </div>
              )}

              <div className="pt-2">
                <button
                  type="submit"
                  disabled={status === 'sending' || !isFormValid}
                  className="inline-flex items-center gap-2 px-6 py-3 bg-foreground text-background text-sm font-medium rounded-sm hover:bg-foreground/90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  {status === 'sending' ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      {t('contact.sending')}
                    </>
                  ) : (
                    <>
                      {t('contact.submit')}
                      <span aria-hidden="true">→</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
      </main>

      <Footer />
    </div>
  );
}
