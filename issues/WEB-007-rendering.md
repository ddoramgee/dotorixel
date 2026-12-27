---
title: Compare rendering strategies for game artwork
status: done
created: 2026-12-27
track: web
---

## Before Web 1.3

Follow [WEB-006](WEB-006-large-canvas.md) with trusted pointer input, stage measurements, visual checks and isolated rendering alternatives. Preserve SHARED-003's pause.

## What to build

Isolate rendering costs in the Web editor harness and compare alternatives before recommending a product change.

## Acceptance criteria

These checks summarize the archived study retrospectively. The timing screens are provisional.

- Compare trusted pointer events and animation callbacks with and without synchronous pixel readback. Separate input, WASM mutation and composition, copies, checker, raster and submission costs from cadence and event latency.
- Profile 512² × 4 × 9 and 1024² × 8. Compare damage updates including discovery cost, visible-area rendering, composite or raster reuse, a checker tile and combinations. Record memory and implementation trade-offs.
- Compare the candidate with baseline across all nine WEB-006 workloads. Report median and p90, checking each drawing tool against 33.3 ms p90 and 20 fps playback for missed Frames or submissions at least 50 ms late. Keep presentation claims out of CPU timings.
- Separately require matching viewport pixels through strokes, preview cancellation, zoom and pan, undo and redo and Frame changes. Preserve raw evidence and document limitations.

## Results

A repeating checker met the move budget in six workloads. Larger scenes remained limited by composition. See the [measurements and limits](../docs/research/web-005-007.md#web-007) and [local archive instructions](../docs/research/web-005-007.md#local-archive).
