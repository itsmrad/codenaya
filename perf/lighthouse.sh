#!/usr/bin/env bash
# Lighthouse on one public page of two builds, in turns. Usage: lighthouse.sh <page> <mobile|desktop> <runs>
set -euo pipefail
page=$1; form=$2; runs=$3
out="$PWD/out"; mkdir -p "$out"
# The landing page's drawing follows the clock: always 11 in the morning, in both versions.
n=$((10#$(date -u +%H) - 11)); TZ="Etc/GMT$( ((n >= 0)) && echo "+$n" || echo "$n")"; export TZ
port() { [ "$1" = old ] && echo 3201 || echo 3202; }
for v in old new; do
  (cd "$v" && CLERK_SECRET_KEY=placeholder npx next start -p "$(port $v)" > "$out/server-$v.log" 2>&1) &
done
for v in old new; do
  for _ in $(seq 60); do curl -sf -o /dev/null "localhost:$(port $v)/logo.svg" && break; sleep 1; done
  for _ in 1 2 3; do curl -s -o /dev/null -w "$v $page %{http_code} %{time_total}s\n" "localhost:$(port $v)$page"; done
  curl -sf -o /dev/null "localhost:$(port $v)$page"
done
flags=(); [ "$form" = desktop ] && flags=(--preset=desktop)
for i in $(seq "$runs"); do
  order="old new"; [ $((i % 2)) = 0 ] && order="new old"
  for v in $order; do
    npx --yes lighthouse@"$LIGHTHOUSE" "http://localhost:$(port $v)$page" "${flags[@]}" --quiet \
      --only-categories=performance,accessibility,best-practices,seo \
      --chrome-flags="--headless=new --no-sandbox" --output=json --output-path="$out/$v-$i.json"
    jq -c '[.categories[].score, .audits["first-contentful-paint"].displayValue, .audits["largest-contentful-paint"].displayValue, .runtimeError.code]' "$out/$v-$i.json" | sed "s/^/$v $i /"
  done
done
kill $(jobs -p) 2>/dev/null || true
