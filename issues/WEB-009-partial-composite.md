---
title: Compare partial composition for large Web drawings
status: done
created: 2026-12-27
track: web
---

## What to build

*Retrospective summary of the recorded investigation and acceptance criteria.*

Build an isolated comparison of current rendering, surface reuse, a single dirty rectangle and batched tiles at 32 px and 64 px. Measure work and memory across five workloads and check the resulting pixels.

## Investigation

This study followed [WEB-007](WEB-007-rendering.md) and [WEB-008](WEB-008-checker-pattern.md) ahead of the [SHARED-003 design review](SHARED-003-document-validation.md). This investigation retained the existing product limits and storage.

## Acceptance criteria

Record costs and 33.3 ms misses across five workloads. Include tracking, preview restoration, transfer, camera reuse, large changes and memory. Independently check exact RGBA and display output after edits, cancellations and invalidations. Preserve the methods, raw data and limitations.

## Results

[Measurements and limits](../docs/research/web-009-011.md#web-009) · [Local archive and reproduction](../docs/research/web-009-011.md#local-archive)

Both tile sizes met the provisional move budget across all cases. At 1024² the highest tool p90 fell from 53.6 ms to 9.6 ms with 32px tiles. A single rectangle still missed some long previews. Full invalidations and cancellation overhead warrant separate work. No product change.

The isolated Rust batch test passed. The two Chromium verification passes matched full-composite RGBA and viewport pixels at 3,170 checkpoints. The unchanged product passed 539 core tests and 44 WASM tests with `cargo test -p dotorixel-core -p dotorixel-wasm`, 1,808 Web tests with `bun run test --maxWorkers=4` and type checking with `bun run check`.
