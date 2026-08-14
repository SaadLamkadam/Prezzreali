#!/usr/bin/env bash
# ============================================================================
# PrezzReali — Canary Verification
# ============================================================================
# Proves the production canary pipeline is wired up and delivering alerts.
#
# Prerequisites:
#   - `gh` CLI installed and authenticated
#   - GitHub repo secrets configured:
#       PROD_API_URL, RESEND_API_KEY, ALERT_EMAIL_TO, ALERTS_FROM_EMAIL
#
# Usage:
#   bash scripts/verify-canary.sh
#
# This script:
#   1. Checks that required GitHub secrets exist
#   2. Triggers the prod-smoke workflow
#   3. Waits for the run to complete (up to 5 minutes)
#   4. Reports pass/fail
# ============================================================================

set -euo pipefail

if [ -t 1 ]; then
  GREEN='\033[0;32m'; RED='\033[0;31m'; YELLOW='\033[1;33m'; BLUE='\033[0;34m'; NC='\033[0m'
else
  GREEN=''; RED=''; YELLOW=''; BLUE=''; NC=''
fi

echo ""
printf "${BLUE}═══════════════════════════════════════════════════════════════${NC}\n"
printf "${BLUE}  PrezzReali — Canary Verification${NC}\n"
printf "${BLUE}═══════════════════════════════════════════════════════════════${NC}\n"
echo ""

# ── Check gh CLI ────────────────────────────────────────────────────────────
if ! command -v gh &> /dev/null; then
  printf "${RED}✗ 'gh' CLI not found. Install: https://cli.github.com/${NC}\n"
  exit 1
fi

if ! gh auth status &> /dev/null; then
  printf "${RED}✗ 'gh' CLI not authenticated. Run: gh auth login${NC}\n"
  exit 1
fi

printf "${GREEN}✓ gh CLI authenticated${NC}\n"

# ── Check required secrets ──────────────────────────────────────────────────
printf "\n${BLUE}▸ Checking GitHub Actions secrets...${NC}\n"
SECRETS=$(gh secret list 2>/dev/null || echo "")

REQUIRED_SECRETS=("PROD_API_URL" "RESEND_API_KEY" "ALERT_EMAIL_TO" "ALERTS_FROM_EMAIL")
ALL_SET=true

for secret in "${REQUIRED_SECRETS[@]}"; do
  if echo "$SECRETS" | grep -q "^${secret}"; then
    printf "  ${GREEN}✓${NC} %s is set\n" "$secret"
  else
    printf "  ${RED}✗${NC} %s is NOT set\n" "$secret"
    ALL_SET=false
  fi
done

if [ "$ALL_SET" = false ]; then
  echo ""
  printf "${YELLOW}⚠ Some secrets are missing. Set them at:${NC}\n"
  echo "  Repo → Settings → Secrets and variables → Actions"
  echo ""
  printf "${YELLOW}Without all 4 secrets, the canary can run but email alerts won't fire.${NC}\n"
  printf "${YELLOW}PROD_API_URL is required for the canary to run at all.${NC}\n"
  echo ""
  read -p "Continue anyway and trigger the workflow? [y/N] " -n 1 -r
  echo ""
  if [[ ! $REPLY =~ ^[Yy]$ ]]; then
    echo "Aborted."
    exit 1
  fi
fi

# ── Trigger the workflow ────────────────────────────────────────────────────
printf "\n${BLUE}▸ Triggering 'Production smoke (canary)' workflow...${NC}\n"
gh workflow run "prod-smoke.yml" 2>/dev/null || gh workflow run "Production smoke (canary)" 2>/dev/null
printf "${GREEN}✓ Workflow triggered${NC}\n"

# ── Wait for completion ─────────────────────────────────────────────────────
printf "\n${BLUE}▸ Waiting for workflow run to complete (up to 5 minutes)...${NC}\n"
sleep 5  # give GitHub a moment to register the run

# Get the most recent run
RUN_ID=$(gh run list --workflow=prod-smoke.yml --limit=1 --json databaseId --jq '.[0].databaseId' 2>/dev/null || echo "")

if [ -z "$RUN_ID" ]; then
  printf "${YELLOW}⚠ Could not find the triggered run. Check manually:${NC}\n"
  echo "  gh run list --workflow=prod-smoke.yml"
  exit 1
fi

printf "  Run ID: %s\n" "$RUN_ID"
printf "  Watching: gh run watch %s\n" "$RUN_ID"

if gh run watch "$RUN_ID" --exit-status 2>/dev/null; then
  echo ""
  printf "${GREEN}═══════════════════════════════════════════════════════════════${NC}\n"
  printf "${GREEN}  ✓ Canary workflow passed!${NC}\n"
  printf "${GREEN}═══════════════════════════════════════════════════════════════${NC}\n"
else
  echo ""
  printf "${RED}═══════════════════════════════════════════════════════════════${NC}\n"
  printf "${RED}  ✗ Canary workflow failed.${NC}\n"
  printf "${RED}═══════════════════════════════════════════════════════════════${NC}\n"
  printf "\n${YELLOW}This may be expected if this is the first run and probes find issues.${NC}\n"
  printf "${YELLOW}Check the run output:${NC}\n"
  echo "  gh run view $RUN_ID --log"
fi

echo ""
printf "${BLUE}▸ Next steps:${NC}\n"
echo "  1. Check your inbox for the alert email (from ALERTS_FROM_EMAIL)"
echo "  2. View the Actions tab: gh run view $RUN_ID --web"
echo "  3. If email didn't arrive, verify Resend sender domain at https://resend.com/domains"
echo ""
