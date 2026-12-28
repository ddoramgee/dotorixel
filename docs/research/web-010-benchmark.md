# WEB-010 full composition benchmark

[WEB-010](../../issues/WEB-010-editor-composite.md#full-composition-follow-up) compares release WASM `WasmDocument.composite()` before and after the direct RGBA copy change. The [original PR #407 table](https://github.com/ddoramgee/dotorixel/pull/407) reports a separate run. Its input descriptions omit the seed and pixel generator. This run uses the same six layer configurations with newly specified pixels. Compare builds within a run.

## Reproduce

Use a checkout containing both revisions in Git history. This run used an Apple M2, macOS 27.2.1 arm64, Node 22.12.0, Bun 1.3.12, Rust 1.89.0 with `wasm32-unknown-unknown`, and wasm-pack 0.14.0. From the repository root, build the product at baseline and candidate in separate temporary directories. The candidate measured here was `757bd75`. Use that revision in place of HEAD if product sources change.

```sh
set -eu
out=$(mktemp -d)
for rev in cd35754 HEAD; do
  mkdir "$out/$rev"
  git archive "$rev" Cargo.toml Cargo.lock crates/core wasm apple/Cargo.toml apple/src package.json | tar -x -C "$out/$rev"
  (cd "$out/$rev" && bun run wasm:build)
done
node docs/research/web-010-benchmark.mjs "$out/cd35754/wasm/pkg" "$out/HEAD/wasm/pkg"
```

The [benchmark](web-010-benchmark.mjs) rejects identical binaries. For each case it builds one 256 × 256 document per build, verifies all 262,144 returned RGBA bytes against the other build, then reuses both documents. All six comparisons passed. The separate [output sweeps](web-010-composite.mjs) cover more channel and alpha combinations.

## Inputs and sampling

Layers are visible, listed bottom to top, at full opacity unless marked. Half means alpha 128. Each layer starts xorshift32 (left 13, unsigned right 17, left 5) at `0x01000001 + zero-based layer index`. In row-major order the low three bytes of one unsigned draw supply R, G and B, least significant first. Constant alpha uses no extra draw. Mixed indexes [0, 128, 255] by the next draw modulo 3. Random uses the low byte of the next draw.

Each pair runs one batch per build, baseline first in the first pair, reversing order every pair. Discard five warm-up pairs and keep 25 pairs per case. Each sample is elapsed time for 12 calls divided by 12. The timed loop adds the red byte of pixel 0 through 11 in turn to a running checksum (415260 including warm-ups). Median and p90 are the 13th and 23rd smallest batch means per build, in ms per call.

## Single local run

| Input | cd35754 median | cd35754 p90 | 757bd75 median | 757bd75 p90 |
| --- | ---: | ---: | ---: | ---: |
| Opaque | 0.9971 | 1.0040 | 0.0574 | 0.0656 |
| Mixed | 1.0134 | 1.0170 | 0.3182 | 0.3248 |
| Opaque, half | 1.9823 | 1.9901 | 1.1009 | 1.1108 |
| Random, mixed, half at 15%, half, mixed | 4.9253 | 4.9325 | 3.3161 | 3.3232 |
| Mixed at 15% | 1.0122 | 1.0255 | 1.0195 | 1.0253 |
| Half at 15% | 1.0031 | 1.0124 | 1.0032 | 1.0088 |

The two single layers at 15% opacity stayed on the scaled path. Their medians rose by 0.0073 and 0.0001 ms respectively while both p90s fell slightly. Run-to-run noise may account for these small differences. Batch means hide individual slow calls. This synthetic Node measurement includes the returned buffer and checksum read. It excludes document construction, browser painting, input latency and Apple native execution.
