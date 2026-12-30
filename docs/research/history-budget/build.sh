#!/bin/sh
set -eu
app="$PWD/target/budget"
mkdir -p target
mkdir "$app"
git archive 38061706572546308e67ca3d819a17810df38008 | tar -x -C "$app"
ln -s "$PWD/node_modules" "$app/node_modules"
cd "$app"
patch -p1 < ../../docs/research/history-budget/cow.patch
patch -p1 < ../../docs/research/history-budget/budget.patch
bun run wasm:build
node_modules/.bin/svelte-kit sync
node_modules/.bin/vite build
