#!/bin/sh
set -eu
set --
for tabs in 1 2; do
  for image in ref none; do
    for edit in all one; do
      for budget in 64 128; do
        set -- "$@" "$budget-$edit-$image-$tabs"
      done
    done
  done
done
sh docs/research/history-budget/measure.sh "$@"
