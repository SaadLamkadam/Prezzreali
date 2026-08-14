# PrezzReali Manual User Testing Protocol v1

Goal: Test whether real Malta shoppers can use PrezzReali to compare Amazon EU prices delivered to Malta without confusion, false trust, or friction.

Core question: Can a user understand which Amazon marketplace is the best option, whether delivery is verified, and what uncertainty remains?

Use Opus as test moderator + evaluator, not as the user. Real users perform tasks; Opus generates scripts, scores evidence, classifies problems.

---

## 1. User tester types

Use 6–8 testers. Minimum useful: 5.

- **U1** — Non-technical Malta shopper. Buys from Amazon occasionally, cares about final delivered price.
- **U2** — Heavy Amazon user in Malta. Already compares Amazon DE/IT/FR/ES manually.
- **U3** — Skeptical user. Distrusts affiliate/comparison sites.
- **U4** — Mobile-first user. Phone only, ideally iPhone/Android on mobile data.
- **U5** — Older / less technical user. May struggle with badges, filters, confidence labels.
- **U6** — Power user. Understands ASINs, Amazon links, marketplace differences.
- **U7** — Accessibility-sensitive user. Keyboard navigation, larger text, reduced motion, screen reader if available.
- **U8** — First-time user outside your circle. No project context.

Do not explain the site too much before the test. Explanation contaminates results.

---

## 2. Test environments

Test separately:

- Desktop Chrome
- Mobile Safari iPhone
- Mobile Chrome Android if available
- Slow mobile network or throttled connection
- Dark mode
- Light mode

Minimum v1 set: 1 desktop user, 3 mobile users, 1 skeptical user, 1 heavy Amazon user.

---

## 3. Opus prompt: create the user-testing pack

```
You are Claude Opus acting as PrezzReali manual user-testing moderator.

Create a user-testing pack for PrezzReali v1.

Site:
https://prezzreali.mt

Product promise:
Compare Amazon EU prices delivered to Malta. Delivery shown when verified. Workers are off. No live scraping. No guaranteed cheapest claim.

Do not over-explain the product to testers.
Do not lead testers toward the correct answer.
Do not tell testers what the badges mean before they interpret them.
Do not ask yes/no satisfaction questions only.
Do not ask users to create accounts or enter payment data.
Do not ask users to buy anything.

Create:
1. moderator script
2. consent/privacy note
3. pre-test questions
4. task list
5. observation checklist
6. post-test questions
7. scoring rubric
8. issue classification matrix
9. final report template

The protocol must test:
- homepage comprehension
- search
- product-page understanding
- marketplace row interpretation
- delivery confidence labels
- stale/unconfirmed data understanding
- affiliate trust
- mobile usability
- CTA clarity
- whether users think prices are live
- whether users think PrezzReali guarantees cheapest
- whether users can choose the best marketplace
- whether users understand when data is missing
```

---

## 4. Moderator script

```
Thanks for helping test PrezzReali. This is a test of the website, not of you. If something is confusing, that is useful feedback.

Please think aloud as you use the site. Say what you expect to happen, what you trust, what you do not trust, and what you would click next.

Do not buy anything. Do not enter payment details. You may open Amazon pages, but stop before login or checkout.

I will not help unless you are completely stuck. I may ask what you are thinking, but I will not explain the site until the end.
```

Privacy note:

```
We are testing the website experience. Do not share passwords, payment details, address details, or private Amazon account information. If an Amazon page asks you to log in, stop there.
```

---

## 5. Pre-test questions

1. Do you live in Malta or buy things delivered to Malta?
2. How often do you use Amazon?
3. Which Amazon marketplaces do you normally use? DE, IT, FR, ES, UK, US?
4. Do you usually check delivery cost before buying?
5. Have you ever noticed different prices between Amazon marketplaces?
6. Do you trust price-comparison websites? Why or why not?
7. Are you using mobile or desktop today?

---

## 6. Task list

One task at a time. Do not explain the correct answer.

### Task 1 — First impression

```
Open https://prezzreali.mt.

Without clicking anything, tell me:
What do you think this website does?
Who is it for?
What would you type first?
Do you think the prices are live, daily, or estimated?
Do you trust it? Why?
```

Pass criteria:

- User understands it compares Amazon EU prices for Malta.
- User does not think it guarantees cheapest.
- User notices delivery/verification caveat.

Fail signals:

- User thinks it sells products directly.
- User thinks it guarantees live cheapest price.
- User does not understand Malta delivery angle.
- User cannot find the search box.

### Task 2 — Search by normal product name

```
Search for "iPhone 15" or a product you might actually buy.
```

Observe:

- Can they search without help?
- Do they understand results?
- Do they see product cards?
- Do they know what to click?
- Do they understand if no exact result appears?

Ask after result:

- What would you click now?
- Why?
- What makes this result trustworthy or not trustworthy?

### Task 3 — Product page decision

```
Open one product result and decide which Amazon marketplace you would use.
```

Observe:

- Can they identify the best delivered price?
- Can they distinguish item price, shipping, and total?
- Do they understand Amazon DE/IT/FR/ES rows?
- Do they notice unavailable or unconfirmed rows?
- Do they understand confidence/freshness labels?
- Do they know what "checkout-only" or pending means if shown?

Critical question:

- Which row would you trust most, and which row would you avoid? Why?

### Task 4 — Uncertainty understanding

```
Find a row where delivery is not fully confirmed or the price is missing. What do you think it means?
```

Pass criteria:

- User understands "missing/unconfirmed" does not mean product does not exist.
- User understands PrezzReali is not fabricating a total.

Fail signals:

- User thinks the site is broken.
- User thinks Amazon does not sell the product.
- User thinks missing shipping means free shipping.
- User thinks "not stated" and "blocked/parser failed" are the same.

### Task 5 — Amazon click trust

```
Before clicking "Open on Amazon," what do you expect to happen?
Do you think the price on Amazon will exactly match this page?
```

Observe:

- Does CTA imply too much certainty?
- Does user know Amazon may show final delivery at checkout?
- Does affiliate disclosure matter?
- Does user feel tricked by outbound click?

### Task 6 — ASIN or Amazon link (power users)

```
Paste an Amazon link or ASIN if you know one.
```

Observe:

- Does it route to product page?
- Does the user understand the result?
- Does a missing product state feel useful or dead?

### Task 7 — Mobile friction

```
Use the site with one hand. Search, open a product, and choose a marketplace.
```

Observe:

- Can they reach search easily?
- Are cards too large?
- Is the product table below the fold?
- Are buttons easy to tap?
- Is there horizontal overflow?
- Does the logo/header waste space?

### Task 8 — Trust and final decision

```
Would you use this site before buying from Amazon in Malta?
What would stop you?
What would make you trust it more?
What one thing should be clearer?
```

---

## 7. Observation checklist

Fill without interrupting the user.

```
Tester ID:
Device:
Browser:
Screen size:
Network:
Date/time:

Homepage:
[ ] Understood Malta Amazon EU comparison
[ ] Found search quickly
[ ] Understood delivery caveat
[ ] Did not assume guaranteed cheapest
[ ] Did not assume live prices

Search:
[ ] Search completed without help
[ ] Results understood
[ ] Empty/missing state understood
[ ] Product card CTA understood

Product page:
[ ] Understood marketplace rows
[ ] Identified best option
[ ] Understood total vs item vs shipping
[ ] Understood confirmed vs estimated/unconfirmed
[ ] Did not misread missing total as free shipping
[ ] Did not see raw/confusing technical text
[ ] CTA felt honest

Mobile:
[ ] No horizontal scroll
[ ] Main decision visible early enough
[ ] Buttons tappable
[ ] Cards not too large
[ ] Header not too dominant

Trust:
[ ] Affiliate relationship not concerning
[ ] Data freshness understood
[ ] Missing data understood
[ ] Would use again

Major confusion moments:
1.
2.
3.

Direct quotes:
1.
2.
3.
```

---

## 8. Scoring rubric

Score each area 0–3.

- 0 = failed / user misunderstood
- 1 = completed with major confusion
- 2 = completed with minor hesitation
- 3 = completed clearly without help

Score:

- Homepage comprehension: 0–3
- Search usability: 0–3
- Product-page decision clarity: 0–3
- Delivery confidence understanding: 0–3
- CTA trust: 0–3
- Mobile usability: 0–3
- Missing-data understanding: 0–3
- Overall trust: 0–3

Interpretation:

- 21–24: strong public UX
- 16–20: usable, needs polish
- 10–15: risky, fix before scaling
- 0–9: public confusion, major redesign needed

---

## 9. Issue severity classification

- **P0** — User is misled about price, delivery, trust, or purchase action. Example: user believes unverified row is confirmed cheapest.
- **P1** — User cannot complete main flow or loses trust. Example: cannot choose marketplace, product page confusing, CTA misleading.
- **P2** — Friction or polish issue. Example: spacing, visual hierarchy, minor copy confusion.
- **P3** — Nice-to-have. Example: user wants filters, favorite products, currency toggle.

Special trust severity:

- **TRUST-P0** — Any UI that makes an unverified delivered total look confirmed.
- **TRUST-P1** — Any copy that makes stale or missing data look current.
- **CTA-P1** — Any outbound Amazon button that appears stronger than the row's confidence.

---

## 10. Opus evaluation prompt after each test

```
You are Claude Opus acting as PrezzReali user-testing evaluator.

Analyze this manual user test.

Do not flatter the product.
Do not generalize beyond the evidence.
Classify every issue by severity.
Separate observed behavior from interpretation.
Extract exact user quotes.
Identify whether any issue violates:
- Product Truth Rule
- Runtime Data Proof Rule
- Affiliate Trust Rule
- Visual Simplicity Rule
- Snapshot Preservation Rule
- v1 workers-off/no-live-scrape promise

Return:
1. session summary
2. task completion table
3. confusion points
4. trust risks
5. mobile risks
6. copy risks
7. CTA risks
8. issue list P0/P1/P2/P3
9. recommended fixes
10. whether the issue belongs to frontend, backend, data, copy, or ops

Here are the notes:
[paste notes]
```

---

## 11. Aggregate report prompt after 5 users

```
You are Claude Opus acting as PrezzReali user-research lead.

Aggregate these 5 manual user tests.

Do not average away severe trust failures.
If one user was seriously misled about price/delivery, preserve it as a major risk.
Separate:
- repeated issues
- one-off issues
- trust-critical issues
- mobile-only issues
- power-user requests

Return:
1. executive verdict
2. top 5 blockers
3. top 5 quick wins
4. severity matrix
5. evidence quotes
6. recommended next implementation lane
7. what not to build yet
8. whether public v1 is understandable enough
9. whether product page should be refactored before marketing push
```

---

## 12. Manual tester "red team" tasks

Give one skeptical user these:

- Try to find where the site might be lying.
- Try to find a product where delivery is unclear.
- Try to find a row that looks clickable but should not be trusted.
- Try to find an old/stale result.
- Try to prove whether the site guarantees cheapest.
- Try to understand how PrezzReali makes money.

---

## 13. Do not ask these bad questions

Avoid:

- Do you like the design?
- Is the site easy?
- Would you use it?
- Does this make sense?

Better:

- What do you think this number means?
- Which marketplace would you choose and why?
- What would you expect after clicking this?
- What information is missing before you trust it?
- What does this badge mean to you?

---

## 14. Final user-testing report template

```
PrezzReali Manual User Testing Report

Date:
Number of testers:
Devices:
Browsers:

Overall verdict:
- READY FOR LIGHT PUBLIC USE
- READY WITH TRUST FIXES
- NOT READY FOR MARKETING PUSH
- BLOCKED BY TRUST CONFUSION

Average score:
Homepage comprehension:
Search usability:
Product-page clarity:
Delivery confidence:
CTA trust:
Mobile usability:
Missing-data understanding:
Overall trust:

P0 issues:
1.

P1 issues:
1.

P2 issues:
1.

Top user quotes:
1.
2.
3.

Most misunderstood concepts:
1.
2.
3.

Recommended next implementation lane:
- ...

Do not build yet:
- ...

Decision:
- keep public v1 quiet
- promote lightly
- fix before promotion
```

---

## 15. Practical test schedule

```
Day 1:
2 users mobile
1 user desktop

Day 2:
1 skeptical user
1 heavy Amazon user
1 older/non-technical user

Day 3:
Aggregate report
Pick top 3 fixes
```

Do not test 20 people before fixing obvious trust problems. Five good sessions will expose most major usability issues.

The main thing to test is not whether people "like" PrezzReali. It is whether they understand:

- This is a Malta Amazon EU comparison tool.
- Prices are not guaranteed live.
- Delivery is shown only when verified.
- Missing data is not a product failure.
- The strongest CTA belongs only to trustworthy rows.
