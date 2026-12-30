#!/bin/sh
# Apply the patch to a fresh copy at the product limit (256) and run the Rust tests.
# Usage: test256.sh <package> [--unpatched]
set -eu
app="$PWD/target/core256-$1${2:-}"
mkdir -p target
mkdir "$app"
git archive 38061706572546308e67ca3d819a17810df38008 | tar -x -C "$app"
cd "$app"
test "${2:-}" = --unpatched || patch -p1 < ../../docs/research/history-cow-claude/cow.patch
grep 'pub const MAX_DIMENSION: u32 = 256;' crates/core/src/canvas.rs
cargo test --locked -p "$1"
