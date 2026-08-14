# PrezzReali Protocol Sweep — 2026-05-09

Snapshot of every active protocol, its current status, the evidence that supports the status, and the next action.

## Summary verdict

**PROTOCOL SYSTEM PARTIAL** — All protocols are committed and indexed. Several are installed but not yet executed end-to-end (manual user tests, CircleCI activation, Lane G implementation). Production safety protocols are PASS after the dispatch leak fix.

---

## Status table

| Protocol                    | Status                  | Evidence                                                                            | Next action                                          | Owner |
| --------------------------- | ----------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------- | ----- |
| T0 Custody                  | PASS                    | `git status` clean on protocol commits; main pushed                                 | maintain per-commit                                  | agent |
| T1 Source Gate              | PASS                    | pre-commit ran TS + frontend tests + backend tests, all green                       | keep enforcing pre-commit                            | agent |
| T6 Production Smoke         | PARTIAL                 | `scripts/smoke-production.js` exists, untracked; checklist updated                  | commit smoke script + run after next deploy          | saad  |
| T7 Accessibility            | PARTIAL                 | A11Y baseline committed; A11Y-007 (Radix button-name) outstanding                   | Lane E2 fix pass: label unlabeled Radix triggers     | saad  |
| T11 Worker/Scraper Safety   | PASS                    | dispatch leak fix verified in production (commit `01dc4cf` line documented)         | recurring 15-min log check after each deploy         | saad  |
| T13 Data Truth              | PARTIAL                 | invariant tests cover key paths; G-SEARCH-STALENESS not yet labelled in UI          | add stale UI label in compare/search                 | agent |
| T16 Manual UX               | INSTALLED — NOT RUN     | `MANUAL_USER_TESTING_PROTOCOL.md` committed                                         | recruit + run 5 sessions, write USER_TEST_REPORT_01  | saad  |
| T17 Mobile Tester           | INSTALLED — NOT RUN     | `e2e/mobile-iphone.spec.ts` covers I10; no real-device session yet                  | bundle into manual user testing round 1              | saad  |
| T18 Observability           | PASS                    | `PRODUCTION_OBSERVATION_LOG.md` updated through dispatch leak fix                   | continue appending after each deploy                 | saad  |
| T19 Release Manager         | PARTIAL                 | RELEASES.md present; no formal release checklist execution                          | adopt smoke + observation workflow per release       | saad  |
| Lane G UX Audit             | INSTALLED — NOT RUN     | `PRODUCT_PAGE_UX_AUDIT.md` committed                                                | wait for freeze + ≥3 user tests before implementing  | saad  |
| G18 CI Recovery (CircleCI)  | PARTIAL                 | `CI_RECOVERY.md` + CircleCI config drafted; pipeline not green yet                  | connect repo, run first green pipeline, branch prot. | saad  |
| Manual User Testing (U1–U8) | INSTALLED — NOT RUN     | this protocol pack now committed                                                    | schedule round 1 (mobile-heavy)                      | saad  |

---

## Protocol-derived top 7 tasks

1. **P1 — Run Manual User Testing Round 1.** Use `MANUAL_USER_TESTING_PROTOCOL.md`. Output: `docs/USER_TEST_REPORT_01.md`.
2. **P1 — Fix stale search labelling (G-SEARCH-STALENESS).** Search results older than 5 days must visibly say stale/outdated. Label first; do not enable workers.
3. **P1 — Audit public route dispatch leaks.** Re-grep `routes/search.js` and the products rehydrate path for any dispatch when `backgroundDispatchEnabled === false`.
4. **P1 — Accessibility Fix Pass 1 (Lane E2).** Fix A11Y-007 critical button-name issues (unlabeled Radix triggers) and shared footer contrast. Rerun `pnpm exec playwright test e2e/accessibility.spec.ts`.
5. **P1 — Production smoke commit + first run.** Track `scripts/smoke-production.js`; run after the next deploy and append to `PRODUCTION_OBSERVATION_LOG.md`.
6. **P2 — CircleCI activation.** Connect repo, achieve a green pipeline, update branch protection to require it.
7. **P2 — Product Page UX Pass 1 (Lane G).** Implement `ClassifiedOffer` + `MarketplaceRow` only after observation window closes and ≥3 user tests are complete. Trust clarity (G-02, G-03, G-04, G-01) before visual polish.

---

## Protocol Compliance

Applied protocols:

- T0 Custody: PASS
- T1 Source Gate: PASS
- T16 Manual UX: INSTALLED — NOT RUN
- T18 Observability: PASS

Evidence:

- Three discrete commits on `main` for protocol install (`MANUAL_USER_TESTING_PROTOCOL.md`, `PROTOCOL_INDEX.md`, this sweep).
- Pre-commit gate (TypeScript + frontend tests + backend tests) green for each commit.

Not applied:

- No runtime, source, deployment, or worker change in this sweep.

Risk:

- None. Documentation-only.

Verdict: **PARTIAL** — protocol system is now active; execution of T16, T7 fix pass, T6 first run, and Lane G implementation remains pending.
