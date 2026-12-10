#!/bin/sh
# Verify every getElementById('...') reference in app.js has a matching id in index.html.
# Usage: scripts/check-dom-ids.sh
cd "$(dirname "$0")/.."
missing=0
total=0
for id in $(grep -oE "getElementById\(['\"][^'\"]+['\"]\)" app.js | sed -E "s/getElementById\(['\"]([^'\"]+)['\"]\)/\1/" | sort -u); do
  total=$((total + 1))
  if ! grep -qE "id=['\"]$id['\"]" index.html; then
    echo "MISSING id in index.html: $id"
    missing=$((missing + 1))
  fi
done
dynamic=$(grep -cE "getElementById\([^'\"]" app.js)
if [ "$dynamic" -gt 0 ]; then
  echo "WARNING: $dynamic getElementById call(s) with non-literal ids (not checked):"
  grep -nE "getElementById\([^'\"]" app.js
fi
if [ "$missing" -gt 0 ]; then
  echo "FAILED: $missing of $total ids missing"
  exit 1
fi
echo "PASSED: all $total getElementById ids exist in index.html"
