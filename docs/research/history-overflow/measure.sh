#!/bin/sh
set -eu
lock="${WEB013_LOCK_DIR:-$PWD/target}/measurement.lock"
mkdir -p "$(dirname "$lock")"
n=0
until mkdir "$lock" 2>/dev/null; do
  test -d "$lock" && test "$n" -lt 120 || exit 2
  sleep 5
  n=$((n+1))
done
trap 'rmdir "$lock"' EXIT
trap 'exit 130' INT TERM
node docs/research/history-overflow/edges.mjs > docs/research/history-overflow/edges.txt
node docs/research/history-overflow/run.mjs "$@"
