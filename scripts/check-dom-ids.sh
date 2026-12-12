#!/bin/sh
# Verify every getElementById('...') reference in app.js has a matching id in index.html (and index-demo.html if present).
# Usage: scripts/check-dom-ids.sh
cd "$(dirname "$0")/.."
missing=0
total=0
targets="index.html"
for demo_html in index-demo*.html; do
  if [ -f "$demo_html" ]; then
    targets="$targets $demo_html"
  fi
done
for id in $(grep -oE "getElementById\(['\"][^'\"]+['\"]\)" app.js | sed -E "s/getElementById\(['\"]([^'\"]+)['\"]\)/\1/" | sort -u); do
  total=$((total + 1))
  for html in $targets; do
    if ! grep -qE "id=['\"]$id['\"]" "$html"; then
      echo "MISSING id in $html: $id"
      missing=$((missing + 1))
    fi
  done
done
dynamic=$(grep -cE "getElementById\([^'\"]" app.js)
if [ "$dynamic" -gt 0 ]; then
  echo "WARNING: $dynamic getElementById call(s) with non-literal ids (not checked):"
  grep -nE "getElementById\([^'\"]" app.js
fi
if [ "$missing" -gt 0 ]; then
  echo "FAILED: $missing missing id reference(s)"
  exit 1
fi
echo "PASSED: all $total getElementById ids exist in $targets"
