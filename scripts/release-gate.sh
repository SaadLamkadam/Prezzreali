#!/usr/bin/env bash
# ============================================================================
# PrezzReali — Local Release Gate
# ============================================================================
# Single command that must pass before any code is promoted. Mirrors what CI
# runs on PRs (quality.yml) so the developer and the pipeline agree on what
# "ready" means.
#
# Usage:
#   npm run check:release
#   make release-check
#   bash scripts/release-gate.sh
#
# Exit codes:
#   0  — all checks passed
#   1  — one or more checks failed (output identifies which)
# ============================================================================

set -euo pipefail

# ── Colours (safe for non-TTY) ──────────────────────────────────────────────
if [ -t 1 ]; then
  GREEN='\033[0;32m'; RED='\033[0;31m'; YELLOW='\033[1;33m'; BLUE='\033[0;34m'; NC='\033[0m'
else
  GREEN=''; RED=''; YELLOW=''; BLUE=''; NC=''
fi

PASS=0
FAIL=0
RESULTS=()

run_step() {
  local label="$1"; shift
  printf "${BLUE}▸ %s${NC}\n" "$label"
  if "$@"; then
    RESULTS+=("${GREEN}✓${NC} $label")
    ((PASS+=1))
  else
    RESULTS+=("${RED}✗${NC} $label")
    ((FAIL+=1))
  fi
}

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_ROOT"

echo ""
printf "${BLUE}═══════════════════════════════════════════════════════════════${NC}\n"
printf "${BLUE}  PrezzReali — Local Release Gate${NC}\n"
printf "${BLUE}═══════════════════════════════════════════════════════════════${NC}\n"
echo ""

# ── 1. Frontend build ───────────────────────────────────────────────────────
run_step "Frontend build (vite)" npm run build

# ── 2. Frontend typecheck ───────────────────────────────────────────────────
run_step "Frontend typecheck (tsc)" npx tsc --noEmit -p tsconfig.app.json

# ── 3. Frontend tests ───────────────────────────────────────────────────────
run_step "Frontend tests (vitest)" npx vitest run --reporter=default

# ── 4. Bundle size check ────────────────────────────────────────────────────
bundle_size_check() {
  local GZ
  GZ=$(cat dist/assets/*.js | gzip -9 | wc -c | tr -d ' ')
  local KB
  KB=$(awk -v b="$GZ" 'BEGIN{printf "%.1f", b/1024}')
  echo "  JS gzipped total: ${KB} KB"

  local MAX_KB=350
  if awk -v kb="$KB" -v max="$MAX_KB" 'BEGIN{exit !(kb > max)}'; then
    echo "  ✗ Bundle gz size ${KB} KB exceeds alert threshold ${MAX_KB} KB (BASELINES.md §1.1)"
    return 1
  fi
  if awk -v kb="$KB" 'BEGIN{exit !(kb > 280)}'; then
    printf "  ${YELLOW}⚠ Bundle gz size ${KB} KB above expected band (<280 KB) — investigate${NC}\n"
  fi
  return 0
}
run_step "Bundle size check" bundle_size_check

# ── 5. Backend tests ────────────────────────────────────────────────────────
run_step "Backend tests (node --test)" bash -c "cd backend && npm test"

# ── 6. Backend invariants ───────────────────────────────────────────────────
run_step "Backend invariants" bash -c "cd backend && npm run check:invariants"

# ── 7. Backend affiliate tag check ──────────────────────────────────────────
run_step "Backend affiliate tags" bash -c "cd backend && npm run check:affiliate"

# ── 8. Category coverage (P1 gates) ─────────────────────────────────────────
run_step "Category coverage (P1 gates)" bash -c "cd backend && npm run check:categories"

# ── Summary ─────────────────────────────────────────────────────────────────
echo ""
printf "${BLUE}═══════════════════════════════════════════════════════════════${NC}\n"
printf "${BLUE}  Release Gate Summary${NC}\n"
printf "${BLUE}═══════════════════════════════════════════════════════════════${NC}\n"
echo ""
for r in "${RESULTS[@]}"; do
  printf "  %b\n" "$r"
done
echo ""

if [ "$FAIL" -gt 0 ]; then
  printf "${RED}  ✗ %d/%d checks failed — do not promote.${NC}\n\n" "$FAIL" "$((PASS + FAIL))"
  exit 1
else
  printf "${GREEN}  ✓ All %d checks passed — safe to promote.${NC}\n\n" "$PASS"
  exit 0
fi
