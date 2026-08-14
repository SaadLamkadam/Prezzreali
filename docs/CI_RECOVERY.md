# CI Recovery — G18 Mitigation

**Status:** superseded by Option A (2026-05-12). See "Final decision" section below.
**Owner:** release infra
**Last updated:** 2026-05-12

## Context

G18 documents a corrupted GitHub Actions event-routing entry on
`saadsirius/malta-price-compare`. A ghost workflow (`workflow_id=272244814`)
no longer exists in the repo but continues to be dispatched on every `push`
and `pull_request`, producing `startup_failure` runs that block required
status checks. Disable/re-enable Actions and re-pushing workflow files have
not cleared the stale routing entry. A GitHub Support ticket has been
prepared but is not yet a confirmed unblock path.

## Decision

Stop fighting GitHub Actions on the release path. Split CI responsibilities:

| Lane            | Provider                   | Purpose                                         |
| --------------- | -------------------------- | ----------------------------------------------- |
| Frontend deploy | Vercel                     | Build + preview + production deploy             |
| Backend deploy  | Railway (manual + smoke)   | Production backend cutover with smoke checklist |
| Quality gate    | CircleCI                   | Build, type, test for frontend + backend        |
| GitHub Actions  | abandoned until support fix | Not in release path                            |

## Today (immediate unblock)

1. **Branch protection** — remove the stale GitHub Actions required check:
   - Settings → Branches → branch protection rule for `main` and `develop`
   - Uncheck the orphaned check name(s) tied to `workflow_id=272244814`
   - Keep Vercel's build/deploy status check as required if available
2. **Do not restore `.github/workflows/`** until support confirms routing is
   clean.
3. **Backend deploys** — continue manual Railway deploy plus
   `docs/PRODUCTION_SMOKE_CHECKLIST.md`.

## This week (CircleCI quality gate)

`.circleci/config.yml` defines two jobs in one `quality_gate` workflow:

### `frontend_quality`

1. Checkout
2. Enable corepack + pnpm 9
3. `pnpm install --frozen-lockfile`
4. `pnpm build`
5. `pnpm exec tsc --noEmit`
6. `pnpm test` (vitest run)

### `backend_quality`

1. Checkout
2. `npm ci` in `backend/`
3. `npm test` in `backend/` (node --test)

Backend job runs with `SKIP_DB=true` and all worker/scraper flags set to
`false` so tests do not touch MongoDB, the network, or any hydration path.

### Explicitly out of scope (first commit)

- Deployments from CircleCI
- Production secrets in CircleCI environment
- Playwright browser tests (added later, after base job is stable)
- Live hydration / scraping / Amazon calls
- Worker startup
- Mutation of any deployed environment

## Branch protection recommendation

Required checks once CircleCI is green:

- Vercel frontend build/deploy (if surfaced as a check)
- `ci/circleci: frontend_quality`
- `ci/circleci: backend_quality`

Not required:

- Any GitHub Actions check tied to deleted workflows
- Old `BuildFailed`, deploy, or release Actions checks

### Manual GitHub UI steps (owner: Saad)

These cannot be applied by an agent. Apply once on the repository
`saadsirius/malta-price-compare` for both `main` and `develop`:

1. GitHub → repo → **Settings** → **Branches** → **Branch protection rules**
2. Edit the rule for `main` (then repeat for `develop`)
3. Under **Require status checks to pass before merging**:
   - **Add** required checks:
     - `ci/circleci: frontend_quality`
     - `ci/circleci: backend_quality`
   - **Remove** any required check tied to the ghost workflow
     `workflow_id=272244814` (visible as a `startup_failure` Action,
     e.g. an orphaned `CI`, `BuildFailed`, or deleted-workflow name)
4. Keep **Require branches to be up to date before merging** enabled
5. Save changes

Validation after save:

- Open a draft PR into `develop`; only the two `ci/circleci:` checks should
  appear as required
- No `startup_failure` GitHub Actions check should block the merge
  requirement set

## Acceptance criteria

- CircleCI pipeline starts on push to `main`, `develop`, and PRs
- Frontend job runs build, type-check, and vitest
- Backend job runs `npm test` with workers disabled
- Failures surface as normal CI failures with logs
- No `startup_failure` ghost runs in the required-check set
- Branch protection can require the CircleCI check once it is stable

## Followups

- Add a Playwright smoke job (separate workflow) once base config is green for
  several days
- Re-evaluate GitHub Actions only after support confirms the routing entry for
  `workflow_id=272244814` is removed
- Decide whether CircleCI should ever drive deploys (default: no — keep deploys
  on Vercel/Railway for blast-radius separation)

---

## Final decision (2026-05-12): Option A — no hosted CI

After installing `.circleci/config.yml` and validating it locally,
the project could not be onboarded to CircleCI (`saadsirius/malta-price-compare`
does not appear in the CircleCI project list even though other repos in
the same GitHub account do). The most likely cause is that the CircleCI
GitHub App does not have access to this repo, which is a GitHub UI
operation and cannot be driven from CLI.

Rather than chase that, the quality gate is moved fully to:

1. **Pre-commit hook** — runs on every commit, locally:
   - `pnpm exec tsc --noEmit`
   - `pnpm test` (vitest, 333 tests)
   - backend `npm test` (node --test, 567 tests)
   - A commit cannot land without this gate passing.
2. **Vercel checks** — every push triggers a Vercel build + preview
   deploy. A broken build blocks the deploy and surfaces as a GitHub
   commit status.
3. **Manual production smoke check** — `docs/PRODUCTION_SMOKE_CHECKLIST.md`
   after any backend deploy on Railway.

This is acceptable while the repo is solo and contributors are not
pushing PRs without the pre-commit hook. Revisit if either:

- Another contributor joins and bypasses pre-commit
- GitHub Support clears the ghost workflow and Actions becomes usable

### Files affected

- `.circleci/config.yml` — retained but inactive. Not deleted so it
  can be reactivated without rewriting if hosted CI becomes useful
  again.
- `docs/KNOWN_GAPS.md` G18 — CircleCI mitigation lane closed.
- `docs/DECISION_LOG.md` D14 — formal record of this decision.

### Acceptance criteria (Option A)

- Pre-commit hook present and runnable: `git config core.hooksPath`
  resolves and `.git/hooks/pre-commit` (or configured path) exists.
- Pre-commit failing must block commit (verified empirically: this
  document was committed under the same gate).
- Vercel project `prezzreali-mt` builds and deploys on push to `main`
  and `develop`.
- Production smoke checklist run after every backend deploy.
