#!/bin/sh
set -eu
git show 38061706572546308e67ca3d819a17810df38008:crates/core/src/canvas.rs >target/canvas320/crates/core/src/canvas.rs
cd target/canvas320
wasm-pack build wasm --target web --out-dir legacy
