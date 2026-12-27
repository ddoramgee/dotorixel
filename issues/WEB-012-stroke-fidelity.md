---
title: Preserve fast pencil and eraser strokes
status: done
created: 2026-12-27
track: web
---

## Problem Statement

When a browser merges moves, connecting only the delivered endpoints cuts across turns. A distinct last point can arrive only on release. WEB-011 reproduced both cases in a separate local study.

## What to build

Process ordered freehand samples in the current event and include a valid release point before ending the stroke. Preserve the existing gesture, history, tool and button semantics. Keep full composition and the 256px limit.

## Acceptance criteria

- At the canvas input boundary verify pointer ownership, sample order, fallback, duplicates, tool changes, cancellation and release. Keep other interactions unchanged.
- In the full editor compare fast and grouped input against sequential active-cell pixels and canvas output, including pixel-perfect, translucent drawing, erasing and single-step undo/redo.
- A stationary release after panning must not extend a stroke. On exit, only extend a freehand stroke while its original button remains held.

## Results

| File | Description |
| --- | --- |
| [PixelCanvasView](../src/lib/canvas/PixelCanvasView.svelte) | Ordered freehand moves, fallback and release handling |
| [Canvas interaction](../src/lib/canvas/canvas-interaction.svelte.ts) | Preserve the drawing pointer across other contacts |
| [Component tests](../src/lib/canvas/PixelCanvasView.svelte.test.ts) | Pointer, tool and cancellation cases |
| [Editor test](../e2e/editor/pixel-perfect.test.ts) | Grouped and individual translucent strokes, erasure and history |
| [Product verification](../docs/research/web-012/README.md) | Delivered coordinates, pixel comparisons, timing and limits |

The four fast Chromium cases differed from their reference before this fix and matched afterwards. Fixed groups also matched in Firefox and WebKit. Physical pen and touch checks remain open.

The [follow-up comparison](../docs/research/web-012/README.md#stationary-release-and-chorded-exit) reproduced and fixed both unintended extensions while preserving genuine release-only points and held-button exits.

Serial checks passed with zero type errors or warnings, 1,824 Web tests and 189 Chromium E2E tests with retries disabled.
