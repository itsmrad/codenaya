#!/usr/bin/env bash
# Puts the newer version's browser harness beside either version's own pages, database code and components.
set -euo pipefail
from=tools/browser-harness; to=$1/browser-harness
mkdir -p "$to"
cp -R "$from"/. "$to"/
cp tools/perf/perf.config.ts tools/perf/perf.spec.ts "$to"/
# A page only the newer version has.
[ -d "$1/src/app/u" ] || rm -rf "$to/app/u"
# As customers get it: what is off by default stays off.
sed -i 's/SHOW_PINNED_PAGES: "true", SHOW_EXPO_PHONE: "true"/SHOW_PINNED_PAGES: "false", SHOW_EXPO_PHONE: "false"/' "$to/next.config.mjs"
grep -q 'SHOW_PINNED_PAGES: "false"' "$to/next.config.mjs"
