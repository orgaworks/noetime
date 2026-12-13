#!/bin/sh
# Full pre-commit validation: unit tests, DOM id check, file:// safety, codebase map freshness.
# Usage: scripts/verify.sh
cd "$(dirname "$0")/.."
fail=0

scripts/test.sh -q || fail=1
scripts/check-dom-ids.sh || fail=1

# file:// compatibility: no ES modules or local fetch().
if grep -nE '<script[^>]*type=["'"'"']module' index.html app.html index-demo*.html; then
  echo "FAILED: <script type=module> breaks file:// usage"; fail=1
fi
if grep -nE '\bfetch\(' app.js; then
  echo "FAILED: fetch() breaks file:// usage"; fail=1
fi

# Codebase map must match current sources.
tmp=$(mktemp)
cp docs/CODEBASE_MAP.md "$tmp"
scripts/gen-codebase-map.sh >/dev/null
if ! cmp -s "$tmp" docs/CODEBASE_MAP.md; then
  echo "NOTE: docs/CODEBASE_MAP.md was stale and has been regenerated; commit it."
  fail=1
fi
rm -f "$tmp"

if [ "$fail" -ne 0 ]; then echo "VERIFY FAILED"; exit 1; fi
echo "VERIFY PASSED"
