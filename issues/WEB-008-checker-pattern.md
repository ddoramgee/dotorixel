---
title: Paint the transparency checker with a repeating tile
status: done
created: 2026-12-27
track: web
---

## Web rendering follow-up

[WEB-007](../docs/research/web-005-007.md#web-007) identified the checker loop as a rendering bottleneck. Keep the existing Web plan and canvas limits intact.

## What to build

Replace the Web editor's per-check transparency background loop with a repeating tile for ordinary zoom levels. Reuse the existing color and rounding rules. Build the tile for the current paint and context without retaining a cache. Leave composition, overlay order and the 256-pixel canvas limit unchanged.

### Acceptance criteria

- Fill the artwork with one pattern rectangle anchored at the rounded pan. Keep the background inside the artwork through zoom and pan. Below 8 pixels per art pixel alternate whole pixels. At 8 and above split each pixel into four checks, giving odd remainders to the top and left.
- Bound the tile side to 512 pixels. Fall back to direct painting at larger sizes, when a tile context or pattern is unavailable, or when pattern creation raises `InvalidStateError`.
- Match the baseline editor at all 24 named states in each of Chromium, Firefox and WebKit, including edits, playback, zoom transitions, guides, selection and a translucent reference. Fail comparisons on page exceptions or error-level console messages.
- Compare checker and renderer submission times on 64² and 256² artwork with identical pointer input. Report median and p90 separately from visual checks.

## Verification

Exercise renderPixelCanvas through its public drawing context and compare the running editor against main. Check zoom, odd checker halves, panning, edges, overlays, editing, playback and pattern failure.

## Results

| File | Description |
|------|-------------|
| [Renderer](../src/lib/canvas/renderer.ts) | Per-paint repeating checker with direct fallback for large or unavailable patterns |
| [Renderer tests](../src/lib/canvas/renderer.test.ts) and [view tests](../src/lib/canvas/PixelCanvasView.svelte.test.ts) | Area-independent fill, zoom transition, odd split, maximum zoom, failure and context doubles |
| [Editor comparison](../docs/research/web-008/README.md) | Reproduction, Chromium timings and before/after pixel records from three engines |

At 256² Chromium renderer submission fell from 14.70 to 0.40 ms median. All 72 paired states matched. No feature status, canvas limit or portability contract changed.

### Validation

- `bun run test --maxWorkers=4` passed 1,808 tests across 101 files including 13 renderer and 59 view tests.
- `bun run check` reported zero errors or warnings.
- `bun run test:e2e --workers=4` passed 188 Chromium tests on a full standalone rerun. During the first run, which overlapped type checking, the interrupted-shape test timed out polling an undefined page-local IndexedDB counter (187 passed). Cause unconfirmed. No storage or test timing changes.
- `node experiments/web008/report.mjs docs/research/web-008` validated archived comparisons and timing samples. See the report for WebKit profile limitations.
