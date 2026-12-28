---
title: Evaluate batched tiles in the full Web editor
status: done
created: 2026-12-27
track: web
---

## What to build

*Retrospective summary of the recorded investigation and acceptance criteria.*

Integrate the [WEB-009](WEB-009-partial-composite.md) 32 px tile candidate into an isolated Svelte editor build. Compare continuous input with full composition at five sizes and check rendering, playback and persistence.

## Investigation

This pre-1.3 study keeps the existing product, history and storage behavior intact. SHARED-003 remains on hold.

## Acceptance criteria

Compare continuous pointer input with full composition at five sizes. Record event coalescing, invalidations, timing, memory, playback and persistence. Check raw and rendered pixels independently of timing and keep failures, limitations and reproduction steps.

## Results

[Measurements and limits](../docs/research/web-009-011.md#web-010) · [Local archive and reproduction](../docs/research/web-009-011.md#local-archive)

Keep batched 32px tiles as a candidate for known edits. All 25 tool/size combinations met the provisional movement budget. Large cancellation and history redraws still missed it. Preserve the 256 limit and SHARED-003 pause.

The 1,670 raw/display checks had zero mismatches across ten sessions including reloads. The unchanged Web and Rust suites passed.

### Full composition follow-up

Web owns this shared Rust change for both shells. At full layer opacity, a transparent source preserves even hidden destination RGB. Otherwise an opaque source or a transparent destination allows a direct RGBA copy. All remaining pixels retain scaled source-over behavior. No shell changes or dependency on SHARED-003.

`Document::composite` tests compare all 65,536 alpha pairs at five layer opacities with scalar blending and cover a three-layer stack where alpha 1 at 15% opacity rounds to zero.

Node 22.12.0 compared release WASM `WasmDocument.composite()` against `cd35754` with no byte differences across two 256³ sweeps. Each varied both channel bytes and one alpha. One used opaque sources over every destination alpha. The other used every source alpha over a bottom layer with alpha 1 at 15% opacity. Green and blue were permutations of red, so this does not cover every RGB tuple.

#### Reproduce the release comparison

Run from the repository root at this change with the baseline in local Git history. The rerun used macOS 27.2.1 arm64, Node 22.12.0, Bun 1.3.12, Rust 1.89.0 with `wasm32-unknown-unknown` installed, and wasm-pack 0.14.0. Build each revision separately with the product release command. The candidate product sources match `6551714`.

```sh
set -eu
out=$(mktemp -d)
for rev in cd35754 HEAD; do
  mkdir "$out/$rev"
  git archive "$rev" Cargo.toml Cargo.lock crates/core wasm apple/Cargo.toml apple/src package.json | tar -x -C "$out/$rev"
  (cd "$out/$rev" && bun run wasm:build)
done
node docs/research/web-010-composite.mjs "$out/cd35754/wasm/pkg" "$out/HEAD/wasm/pkg"
```

The [comparison script](../docs/research/web-010-composite.mjs) repeats the original inputs. For each byte `a`, pixel (column `d`, row `s`) in a 256 × 256 document has bottom RGB `[d, 255-d, d XOR 51]` and top RGB `[s, 255-s, s XOR 90]`. Both layers are visible and the top layer has full opacity.

- Opaque source uses bottom alpha `a` at full opacity and top alpha 255.
- Rounded-zero destination uses bottom alpha 1 at 15% opacity and top alpha `a`. The bottom retains RGB after its alpha rounds to zero, including when the top contributes nothing.

Expected and observed output for the two sweeps follows. Identical binaries, incorrect output lengths or any differing byte fail the run.

```text
opaque source: 16777216 pixels, 67108864 bytes, 0 differences
rounded-zero destination: 16777216 pixels, 67108864 bytes, 0 differences
```

This checks baseline agreement for two-layer RGBA output only. It cannot detect defects common to both builds or establish browser rendering, Apple behavior or performance.

See the [release WASM benchmark](../docs/research/web-010-benchmark.md) for six timed inputs, reproduction steps and results.
