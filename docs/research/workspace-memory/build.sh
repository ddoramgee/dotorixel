#!/bin/sh
set -eu
root="$PWD"
app="$root/target/ref-shared"
mkdir -p target
mkdir "$app"
git archive 38061706572546308e67ca3d819a17810df38008 | tar -x -C "$app"
ln -s "$root/node_modules" "$app/node_modules"
cd "$app"
for name in cow budget share; do
  patch -p1 < "$root/docs/research/reference-sharing/$name.patch"
done
bun run wasm:build
node_modules/.bin/svelte-kit sync
node_modules/.bin/vite build
