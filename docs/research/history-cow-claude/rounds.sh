#!/bin/sh
# Run every condition once, in the fixed order, each in a fresh browser process.
# A condition that hits the resource stop does not cancel the ones after it.
for mode in cow-one256 cow-all320 full-one320 full-all256 cow-one320 full-all320 cow-all256 full-one256; do
  echo "== $mode start $(date +%T)"
  sh docs/research/history-cow-claude/measure.sh "$mode"
  echo "== $mode exit $? $(date +%T)"
  sleep 10
done
