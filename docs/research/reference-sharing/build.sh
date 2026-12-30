#!/bin/sh
set -eu
d="$PWD/docs/research/reference-sharing"
mkdir -p target
for mode in deep shared; do
  (
    app="$PWD/target/ref-$mode"
    mkdir "$app"
    git archive 38061706572546308e67ca3d819a17810df38008 | tar -x -C "$app"
    ln -s "$PWD/node_modules" "$app/node_modules"
    cd "$app"
    patch -p1 < "$d/cow.patch"
    patch -p1 < "$d/budget.patch"
    if test "$mode" = shared; then
      patch -p1 < "$d/share.patch"
    fi
    bun run wasm:build
    node_modules/.bin/svelte-kit sync
    node_modules/.bin/vite build
  )
done
