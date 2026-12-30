#!/bin/sh
set -eu
d="$PWD/docs/research/history-overflow"
mkdir -p target
mkdir target/overflow
git archive 38061706572546308e67ca3d819a17810df38008 | tar -x -C target/overflow
ln -s "$PWD/node_modules" target/overflow/node_modules
cd target/overflow
patch -p1 < "$d/prototype.patch"
bun run wasm:build
node_modules/.bin/svelte-kit sync
node_modules/.bin/vite build
