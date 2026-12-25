#!/usr/bin/env bash
# Puts the newer version's browser harness beside either version's own pages, database code and components.
set -euo pipefail
from=tools/browser-harness; to=$1/browser-harness
mkdir -p "$to"
cp -R "$from"/. "$to"/
cp tools/perf/perf.config.ts tools/perf/perf.spec.ts "$to"/
# Only what is measured: the dashboard and the project page. Some others exist only in the newer version.
rm -rf "$to"/app/{u,showcase,settings,bots,broken}
# As customers get it: what is off by default stays off.
sed -i 's/SHOW_PINNED_PAGES: "true", SHOW_EXPO_PHONE: "true"/SHOW_PINNED_PAGES: "false", SHOW_EXPO_PHONE: "false"/' "$to/next.config.mjs"
grep -q 'SHOW_PINNED_PAGES: "false"' "$to/next.config.mjs"
