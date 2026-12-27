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
