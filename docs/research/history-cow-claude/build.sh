#!/bin/sh
set -eu
app="$PWD/target/canvas320"
mkdir -p target
mkdir "$app"
git archive 38061706572546308e67ca3d819a17810df38008 | tar -x -C "$app"
ln -s "$PWD/node_modules" "$app/node_modules"
cd "$app"
sed -i '' 's/pub const MAX_DIMENSION: u32 = 256;/pub const MAX_DIMENSION: u32 = 320;/' crates/core/src/canvas.rs
sed -i '' 's/constructor(deps: WorkspaceDeps) {/constructor(deps: WorkspaceDeps) { if(typeof window !== "undefined") window.ws=this;/' src/lib/canvas/editor-session/workspace.svelte.ts
bun run wasm:build
node_modules/.bin/svelte-kit sync
node_modules/.bin/vite build
mv build full
patch -p1 < ../../docs/research/history-cow-claude/cow.patch
bun run wasm:build
node_modules/.bin/vite build
mv build cow
