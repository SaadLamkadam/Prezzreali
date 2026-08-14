# Legal & Compliance Architecture

How PrezzReali satisfies its legal and contractual obligations. Read this before changing any legal page, footer, privacy text, or analytics integration.

---

## Obligations in scope

| Source | Requirement | How it's satisfied |
|---|---|---|
| GDPR Art. 13 / 14 | Privacy notice when collecting personal data | `src/pages/PrivacyPolicy.tsx` at `/privacy` |
| GDPR Art. 28 | Sub-processor disclosure | "Data Processors" section of `/privacy` — must list every actual processor |
| GDPR Art. 15–22 | Data subject rights + a way to exercise them | `mailto:dpo@prezzreali.mt` + `/contact` form |
| Amazon EU Associates Operating Agreement | Visible affiliate disclosure | `src/pages/AffiliateDisclosure.tsx` at `/affiliate-disclosure` + footer bottom-bar text |
| Maltese consumer law | Terms governing service use | `src/pages/TermsOfUse.tsx` at `/terms` |
| ePrivacy Directive | Cookie disclosure | "Cookies" section of `/privacy` — declares Stripe functional cookies only |

---

## Pages

| Path | File | Audience | Last meaningful update |
|---|---|---|---|
| `/privacy` | `src/pages/PrivacyPolicy.tsx` | All users, GDPR auditors | 2026-05-12 |
| `/terms` | `src/pages/TermsOfUse.tsx` | All users | 2026-05-12 |
| `/affiliate-disclosure` | `src/pages/AffiliateDisclosure.tsx` | Amazon Associates compliance | 2026-05-12 |
| `/about` | `src/pages/About.tsx` | SEO, trust | 2026-05-12 |
| `/amazon-malta-shopping` | `src/pages/AmazonMaltaShopping.tsx` | SEO — Malta shoppers | 2026-05-12 |

All five must:
1. Be wired in `src/App.tsx` as a `<Route>`.
2. Be added to the Vercel SPA route allowlist in `vercel.json` (the regex after `{ "handle": "filesystem" }`).
3. Be reachable via the global `Footer` legal column.

If any of the three is missing, the route returns HTTP 404 even though the SPA shell renders — this **breaks SEO indexing** and was the root cause of the 2026-05-12 incident (PR #12).

---

## Email infrastructure

**Provider:** Forward Email (forwardemail.net) — free plan, open-source, no message storage on their servers (forwarding only).

**DNS records** (live in Vercel DNS for `prezzreali.mt`):

| Type | Name | Value | Priority |
|---|---|---|---|
| MX | `@` | `mx1.forwardemail.net` | 10 |
| MX | `@` | `mx2.forwardemail.net` | 10 |
| TXT | `@` | `forward-email=saad.lamkadam@gmail.com` | — |
| TXT | `@` | `v=spf1 a mx include:spf.forwardemail.net -all` | — |

**Routing:** the `forward-email=…` TXT is a catch-all — every `<anything>@prezzreali.mt` forwards to `saad.lamkadam@gmail.com`.

**Addresses publicly advertised on the site:**

- `dpo@prezzreali.mt` — GDPR data-subject requests (in `/privacy` and `/contact`)
- `legal@prezzreali.mt` — terms questions (in `/terms`)
- `hello@prezzreali.mt` — general (in `/contact` and any future "email us" CTAs)

These are not separate inboxes; they're aliases that all land in the same Gmail. Treat them semantically — when adding new contact surfaces, use the alias that matches the intent.

**Disclosure in privacy policy:** Forward Email is listed in the "Data Processors" section because they handle email in transit. This must remain accurate — if the provider changes, the policy must change too.

---

## Sub-processor accuracy rule

The "Data Processors" list in `src/pages/PrivacyPolicy.tsx` must reflect the **actually-running** stack. A processor named there but not in use is GDPR misrepresentation; a processor in use but not named is a GDPR omission.

Current authoritative list:

| Processor | Purpose | Where used |
|---|---|---|
| Railway | Backend hosting | `backend/` |
| MongoDB Atlas | Database | `backend/src/db/connection.js` |
| Vercel | Frontend CDN + DNS | All frontend deploys + `vercel.json` |
| Stripe | Payments | `src/pages/Donate.tsx`, Stripe-related backend routes |
| Sentry | Error tracking | `src/lib/sentry.ts`, backend sentry init |
| Umami Cloud | Analytics (cookieless, EU-hosted) | `index.html` script tag, `src/lib/umami.ts` |
| Forward Email | Custom-domain email forwarding | DNS only (no app code) |

**If you add an analytics, hosting, payment, or email vendor, you must update this list in the same PR.** A vendor change without a corresponding privacy policy update is a P1 compliance gap.

---

## Footer contract

`src/components/Footer.tsx` must contain:

1. A "Legal" column with links to `/privacy`, `/terms`, `/affiliate-disclosure`.
2. A bottom-bar line declaring Amazon EU Associates participation (Amazon contract requirement).

Both are global — they appear on every page that renders `<Footer />`.

---

## Structured data

Schema.org JSON-LD wired in `src/lib/seo/jsonld.ts`, injected by `src/components/SEOHead.tsx`:

- `organizationLd()` — Organization schema with Malta `areaServed`
- `websiteLd()` — WebSite schema with `SearchAction` (enables Google Sitelinks search box)
- `breadcrumbLd()` — BreadcrumbList for product pages
- FAQ schema on homepage

Geo meta tags in the static shell (`index.html` via SEOHead static block):

```
<meta name="geo.region" content="MT" />
<meta name="geo.placename" content="Malta" />
<meta name="geo.position" content="35.8997;14.5147" />
<meta name="ICBM" content="35.8997, 14.5147" />
```

These tell Google the site is geographically relevant to Malta. Do not remove without a replacement signal.

---

## Verification checklist when changing any of the above

Before merging a change to legal copy, vendor disclosure, or email setup:

- [ ] If the change adds a route, it is in `vercel.json` SPA allowlist (see INV-SPA-ROUTE-001).
- [ ] If the change adds a vendor, the Privacy Policy's "Data Processors" list is updated.
- [ ] If the change removes a vendor, the Privacy Policy is also updated.
- [ ] If the change adds a contact surface, it uses one of the existing aliases (or a new alias is added to Forward Email's catch-all, which it is by default).
- [ ] Production runtime check: `curl -s -o /dev/null -w "%{http_code}" https://prezzreali.mt/<path>` returns `200`, not `404`.

---

## Incident reference

**2026-05-12 — SPA route 404 bug.** Legal pages (`/privacy`, `/terms`, `/affiliate-disclosure`, `/about`, `/amazon-malta-shopping`) returned HTTP 404 because the Vercel route allowlist in `vercel.json` did not include them. Browsers saw the SPA shell; crawlers saw 404. Fixed in PR #12. INV-SPA-ROUTE-001 prevents recurrence.

**2026-05-12 — Privacy policy named wrong analytics vendor.** Policy listed Plausible; production uses Umami. Fixed in PR #13. INV-COMPLIANCE-001 prevents recurrence.
