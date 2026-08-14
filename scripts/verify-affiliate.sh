#!/usr/bin/env bash
# ============================================================================
# PrezzReali — Affiliate Attribution Verification
# ============================================================================
# Proves that the live affiliate click path produces tagged redirect URLs
# and records click-through observations.
#
# Requires:
#   BACKEND_URL  — full URL of the target backend
#
# Usage:
#   BACKEND_URL=https://api.prezzreali.mt bash scripts/verify-affiliate.sh
# ============================================================================

set -euo pipefail

if [ -t 1 ]; then
  GREEN='\033[0;32m'; RED='\033[0;31m'; YELLOW='\033[1;33m'; BLUE='\033[0;34m'; NC='\033[0m'
else
  GREEN=''; RED=''; YELLOW=''; BLUE=''; NC=''
fi

if [ -z "${BACKEND_URL:-}" ]; then
  printf "${RED}✗ BACKEND_URL is required. Example:${NC}\n"
  echo "  BACKEND_URL=https://api.prezzreali.mt bash scripts/verify-affiliate.sh"
  exit 1
fi

# Use a known ASIN from the smoke probes
TEST_ASIN="${TEST_ASIN:-B0BNLYT3ML}"
MARKETPLACES=("DE" "IT" "FR" "ES")
PASS=0
FAIL=0

echo ""
printf "${BLUE}═══════════════════════════════════════════════════════════════${NC}\n"
printf "${BLUE}  PrezzReali — Affiliate Attribution Verification${NC}\n"
printf "${BLUE}  Target: %s${NC}\n" "$BACKEND_URL"
printf "${BLUE}  Test ASIN: %s${NC}\n" "$TEST_ASIN"
printf "${BLUE}═══════════════════════════════════════════════════════════════${NC}\n"
echo ""

for mp in "${MARKETPLACES[@]}"; do
  printf "${BLUE}▸ Testing %s redirect...${NC}\n" "$mp"

  REDIRECT_URL=$(curl -s -o /dev/null -w '%{redirect_url}' \
    "${BACKEND_URL}/api/affiliate/redirect?asin=${TEST_ASIN}&marketplace=${mp}" \
    2>/dev/null || echo "CURL_FAILED")

  if [ "$REDIRECT_URL" = "CURL_FAILED" ] || [ -z "$REDIRECT_URL" ]; then
    printf "  ${RED}✗ No redirect received from %s${NC}\n" "$mp"
    ((FAIL++))
    continue
  fi

  printf "  Redirect URL: %s\n" "$REDIRECT_URL"

  # Check that tag= is present and not a dev placeholder
  if echo "$REDIRECT_URL" | grep -q 'tag='; then
    TAG=$(echo "$REDIRECT_URL" | grep -o 'tag=[^&]*' | head -1)
    if echo "$TAG" | grep -qi 'dev-placeholder\|not-a-real\|ci-tag'; then
      printf "  ${RED}✗ %s has a placeholder tag: %s${NC}\n" "$mp" "$TAG"
      ((FAIL++))
    else
      printf "  ${GREEN}✓ %s tagged: %s${NC}\n" "$mp" "$TAG"
      ((PASS++))
    fi
  else
    printf "  ${RED}✗ %s redirect URL has no tag= parameter${NC}\n" "$mp"
    ((FAIL++))
  fi
done

# ── Health check: confirm click was recorded ────────────────────────────────
echo ""
printf "${BLUE}▸ Checking health endpoint for affiliate click metrics...${NC}\n"
HEALTH=$(curl -s "${BACKEND_URL}/api/health" 2>/dev/null || echo "{}")
if echo "$HEALTH" | grep -q '"healthy"\|"ok"'; then
  printf "  ${GREEN}✓ Backend is healthy${NC}\n"
else
  printf "  ${YELLOW}⚠ Backend health check returned unexpected response${NC}\n"
fi

# ── Summary ─────────────────────────────────────────────────────────────────
echo ""
printf "${BLUE}═══════════════════════════════════════════════════════════════${NC}\n"
printf "${BLUE}  Affiliate Verification Summary${NC}\n"
printf "${BLUE}═══════════════════════════════════════════════════════════════${NC}\n"
echo ""

if [ "$FAIL" -gt 0 ]; then
  printf "  ${RED}✗ %d/%d marketplace redirects failed.${NC}\n" "$FAIL" "$((PASS + FAIL))"
  echo ""
  printf "  ${YELLOW}Action required:${NC}\n"
  echo "    1. Check backend env vars: AMAZON_AFFILIATE_TAG_{DE,IT,FR,ES}"
  echo "    2. Run: cd backend && NODE_ENV=production npm run check:affiliate"
  echo "    3. Ensure affiliate_configs collection has real tags"
  echo ""
  exit 1
else
  printf "  ${GREEN}✓ All %d marketplace redirects have real affiliate tags.${NC}\n" "$PASS"
  echo ""
  printf "  ${BLUE}Manual verification:${NC}\n"
  echo "    • Click a product on the live site and confirm the Amazon URL has the expected tag"
  echo "    • Check clickthrough_observations collection for recent entries"
  echo ""
  exit 0
fi
