#!/bin/sh
# Run pure-logic unit tests by loading app.js into JavaScriptCore.
# Usage: scripts/test.sh [-q] [name-filter]
set -e
cd "$(dirname "$0")/.."
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc
"$JSC" app.js tests/core.test.js -- "$@"
