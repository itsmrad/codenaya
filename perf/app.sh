#!/usr/bin/env bash
# One signed-in screen of two builds in the browser harness, in turns. Usage: app.sh <scene> <laptop|phone> <rounds> <visits>
set -euo pipefail
export SCENE=$1 PROFILE=$2 VISITS=$4 OUT="$PWD/out"
mkdir -p "$OUT"
n=$((10#$(date -u +%H) - 11)); TZ="Etc/GMT$( ((n >= 0)) && echo "+$n" || echo "$n")"; export TZ
port() { case $1 in old) echo 3201;; new) echo 3202;; fix) echo 3203;; esac; }
read -ra versions <<< "$VERSIONS"
for v in "${versions[@]}"; do
  (cd "$v" && npx next start browser-harness -p "$(port $v)" > "$OUT/server-$v.log" 2>&1) &
done
for v in "${versions[@]}"; do
  for _ in $(seq 60); do curl -sf -o /dev/null "localhost:$(port $v)/logo.svg" && break; sleep 1; done
  curl -s -o /dev/null "localhost:$(port $v)/" || true
done
for i in $(seq "$3"); do
  # Each version goes first in turn.
  n=${#versions[@]}
  for k in $(seq 0 $((n - 1))); do v=${versions[$(((i + k) % n))]}
    (cd "$v" && VERSION=$v ROUND=$i PORT=$(port $v) npx playwright test -c browser-harness/perf.config.ts)
  done
done
kill $(jobs -p) 2>/dev/null || true
