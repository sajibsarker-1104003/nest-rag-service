#!/usr/bin/env bash
# One scheduled soak round for the 2-week test. Run it from cron (see docs/soak-2week.md).
# Needs: EMAIL, PASSWORD (a test user), IN_PRICE_PER_M, OUT_PRICE_PER_M. Optional: BASE_URL, REQUESTS.
set -euo pipefail
cd "$(dirname "$0")/.."
BASE_URL=${BASE_URL:-http://localhost:8080}
TOKEN=$(curl -s -X POST "$BASE_URL/user/login" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}" | jq -r .access_token)
[ -n "$TOKEN" ] && [ "$TOKEN" != "null" ] || { echo "login failed" >&2; exit 1; }
STAMP=$(date +%F_%H%M)
mkdir -p soak-history
TOKEN=$TOKEN DURATION_MIN=0 REQUESTS=${REQUESTS:-100} yarn --silent soak > "soak-history/$STAMP.log" 2>&1 || true
cp soak-summary.md "soak-history/$STAMP-summary.md"
grep -E "^(P50|P95|Completed)" "soak-history/$STAMP.log" | tr '\n' ' ' | sed "s/^/$STAMP /" >> soak-history/index.txt
echo >> soak-history/index.txt
