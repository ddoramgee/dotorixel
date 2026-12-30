#!/bin/sh
# Run one command while holding the shared measurement lock. Exit 75 if still busy after WAIT seconds.
lock="${WEB013_LOCK_DIR:-$PWD/target}/measurement.lock"
mkdir -p "$(dirname "$lock")" || exit 2
i=0
until mkdir "$lock" 2>/dev/null; do
	i=$((i + 2))
	if [ "$i" -gt "${WAIT:-50}" ]; then echo busy; exit 75; fi
	sleep 2
done
trap 'rmdir "$lock"' EXIT
trap 'exit 130' INT TERM
"$@"
