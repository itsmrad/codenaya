#!/usr/bin/env bash
# Builds until the fonts, which come from the network during the build, arrive in a usable form. Usage: build.sh <next build arguments>
for i in 1 2 3 4 5 6 7 8; do
  rm -rf "${1:-.}/.next"
  npx next build "$@" && { echo "built at try $i"; exit 0; }
  sleep 15
done
exit 1
