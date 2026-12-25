#!/usr/bin/env bash
# One signed-in screen of two builds in the browser harness, in turns. Usage: app.sh <scene> <laptop|phone> <rounds> <visits>
set -euo pipefail
export SCENE=$1 PROFILE=$2 VISITS=$4 OUT="$PWD/out"
mkdir -p "$OUT"
n=$((10#$(date -u +%H) - 11)); TZ="Etc/GMT$( ((n >= 0)) && echo "+$n" || echo "$n")"; export TZ
port() { [ "$1" = old ] && echo 3201 || echo 3202; }
for v in old new; do
  (cd "$v" && npx next start browser-harness -p "$(port $v)" > "$OUT/server-$v.log" 2>&1) &
done
for v in old new; do
  for _ in $(seq 60); do curl -sf -o /dev/null "localhost:$(port $v)/logo.svg" && break; sleep 1; done
  curl -s -o /dev/null "localhost:$(port $v)/" || true
done
for i in $(seq "$3"); do
  order="old new"; [ $((i % 2)) = 0 ] && order="new old"
  for v in $order; do
    (cd "$v" && VERSION=$v ROUND=$i PORT=$(port $v) npx playwright test -c browser-harness/perf.config.ts)
  done
done
kill $(jobs -p) 2>/dev/null || true
