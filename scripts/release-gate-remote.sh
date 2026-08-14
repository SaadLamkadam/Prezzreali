#!/usr/bin/env bash
# ============================================================================
# PrezzReali — Remote Release Gate
# ============================================================================
# Extends the local release gate with production-facing smoke and baseline
# checks. Run this before promoting a build to production.
#
# Requires:
#   BACKEND_URL  — full URL of the target backend (e.g. https://api.prezzreali.mt)
#
# Usage:
#   BACKEND_URL=https://api.prezzreali.mt npm run check:release:remote
#   BACKEND_URL=https://api.prezzreali.mt make release-check-remote
#   BACKEND_URL=https://api.prezzreali.mt bash scripts/release-gate-remote.sh
# ============================================================================

set -euo pipefail

if [ -t 1 ]; then
  GREEN='\033[0;32m'; RED='\033[0;31m'; BLUE='\033[0;34m'; NC='\033[0m'
else
  GREEN=''; RED=''; BLUE=''; NC=''
fi

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_ROOT"

# ── Validate BACKEND_URL ────────────────────────────────────────────────────
if [ -z "${BACKEND_URL:-}" ]; then
  printf "${RED}✗ BACKEND_URL is required. Example:${NC}\n"
  echo "  BACKEND_URL=https://api.prezzreali.mt npm run check:release:remote"
  exit 1
fi

echo ""
printf "${BLUE}═══════════════════════════════════════════════════════════════${NC}\n"
printf "${BLUE}  PrezzReali — Remote Release Gate${NC}\n"
printf "${BLUE}  Target: %s${NC}\n" "$BACKEND_URL"
printf "${BLUE}═══════════════════════════════════════════════════════════════${NC}\n"
echo ""

# ── 1. Run local gate first ─────────────────────────────────────────────────
printf "${BLUE}▸ Running local release gate first...${NC}\n"
bash scripts/release-gate.sh
echo ""

# ── 2. Remote baselines ─────────────────────────────────────────────────────
printf "${BLUE}▸ Running baselines against %s ...${NC}\n" "$BACKEND_URL"
(cd backend && BACKEND_URL="$BACKEND_URL" npm run check:baselines)
echo ""

# ── 3. Remote smoke ─────────────────────────────────────────────────────────
printf "${BLUE}▸ Running smoke probes against %s ...${NC}\n" "$BACKEND_URL"
(cd backend && API="$BACKEND_URL" node src/scripts/smoke.js)
echo ""

# ── 4. Live affiliate attribution ───────────────────────────────────────────
printf "${BLUE}▸ Verifying live affiliate redirects against %s ...${NC}\n" "$BACKEND_URL"
(cd backend && BACKEND_URL="$BACKEND_URL" npm run check:affiliate:live)
echo ""

printf "${GREEN}═══════════════════════════════════════════════════════════════${NC}\n"
printf "${GREEN}  ✓ Remote release gate passed.${NC}\n"
printf "${GREEN}═══════════════════════════════════════════════════════════════${NC}\n"
echo ""
