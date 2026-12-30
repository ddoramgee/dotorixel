#!/bin/sh
# Build the experimental editor in a disposable directory. Run from the repository root.
# usage: build.sh <absolute output dir>. Product sources are never modified.
set -eu
out=$1
base=38061706572546308e67ca3d819a17810df38008
tools=$(cd "$(dirname "$0")" && pwd)
app="$out/app"
mkdir -p "$app"
git archive "$base" | tar -xf - -C "$app"
# Offline copy of the translation plugins, when the checkout has one.
if test -d "${INLANG_CACHE:-project.inlang/cache}"; then
	cp -R "${INLANG_CACHE:-project.inlang/cache}" "$app/project.inlang/"
fi
ln -s "$PWD/node_modules" "$app/node_modules"
python3 "$tools/hooks.py" "$app"
cd "$app"
wasm-pack build wasm --target web --out-dir pkg
node_modules/.bin/svelte-kit sync
node_modules/.bin/vite build
shasum -a 256 wasm/pkg/dotorixel_wasm_bg.wasm | tee "$out/wasm.sha256"
