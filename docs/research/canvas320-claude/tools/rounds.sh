#!/bin/sh
# usage: rounds.sh <build output dir>. The lock is released between rounds.
here=$(dirname "$0")
for spec in "headless 0" "headless 1" "headless 2" "headless 3" "headless 4" "headless 5" "gpu 0" "gpu 1" "gpu 2" "gpu 3"; do
	set -- "$1" $spec
	start=$(date +%s)
	WAIT=900 sh "$here/locked.sh" node "$here/run.mjs" "$1" time "$3" "$2" >"$1/round-$2-$3.log" 2>&1
	echo "$2 $3 exit $? $(($(date +%s) - start))s"
	sleep 3
done
