# PrezzReali Protocol Index

Every change must identify which protocol applies before implementation starts.

## Active protocols

1. **TESTER_PROTOCOL.md** — Technical testing taxonomy T0–T20.
2. **MANUAL_USER_TESTING_PROTOCOL.md** — Real-user testing with U1–U8 user types.
3. **PRODUCTION_SMOKE_CHECKLIST.md** — Read-only production verification after deploy.
4. **ACCESSIBILITY_BASELINE.md** — Axe baseline and known A11Y issues.
5. **PRODUCT_PAGE_UX_AUDIT.md** — Lane G design audit and post-freeze implementation plan.
6. **CI_RECOVERY.md** — CircleCI replacement for broken GitHub Actions.
7. **PRODUCTION_OBSERVATION_LOG.md** — Post-launch observation and dispatch-leak incident history.
8. **KNOWN_GAPS.md** — Source of truth for accepted gaps.

## Rule

Every new change must identify which protocol applies before implementation starts.

Every Claude/Opus final report must include a Protocol Compliance block:

```
Applied protocols:
- T0:
- T1:
- T6:
- T13:

Evidence:
- ...

Not applied:
- ...

Risk:
- ...

Verdict:
- PASS / PARTIAL / FAIL / BLOCKED
```
