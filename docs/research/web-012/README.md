# WEB-012 — Freehand input on the Web editor

[Issue](../../../issues/WEB-012-stroke-fidelity.md) · [Component coverage](../../../src/lib/canvas/PixelCanvasView.svelte.test.ts) · [Editor regression](../../../e2e/editor/pixel-perfect.test.ts)

## Decision

Consume the coalesced list once per freehand move, in order, falling back to the parent when the list is empty or unavailable. The existing interaction skips consecutive identical document pixels. Apply a distinct in-bounds release point before ending a started stroke. Keep touch deferral, the original tool and button, and the existing cancellation behavior. A canceled pencil or eraser stroke retains its already applied pixels in one undo entry. Cancellation adds no release point.

The earlier local WEB-011 study found that both immediate processing and queuing across events could preserve the tested paths. Immediate processing avoided a second queue and its release delay. This product change keeps the current full compositor, 256px limit, history, session and storage paths.

## Product comparison

Compared main `add53ed` with this change on Apple M2, macOS 27.2.1, Node 22.12.0 and headless Playwright, 1440×960 CSS pixels at DPR 1. Both temporary static builds used the normal release WASM and exposed Workspace to the harness solely for fixture setup, inspection and history calls. No input or renderer substitutions. Each run used a fresh profile and local assets with external font CSS suppressed.

Open a 256² single-frame document at 1:1 with pan (20,20). Use four visible pixel layers with opacity 1. For each zero-based row-major pixel index i, paint the second layer and every seventh pixel on the others with RGB (5,83,241), alpha 145 if i is divisible by three and 255 otherwise. Leave other pixels transparent. Activate the second layer. Use RGBA (254,13,70,128) and pixel perfect on for pencil, off for eraser. Reset by undo between strokes.

### Input record

The first point is mouse down. Dispatch the next 28 absolute document coordinates as moves, then immediately release at the last coordinate. In Chromium 145.0.7632.6 use CDP Input.dispatchMouseEvent, waiting for each response for the reference, then submitting without awaiting individual responses at nominal 10 and 2 ms intervals for the fast cases. Wait two animation frames after release before reading.

```text
25,25 29,26 30,29 31,29 31,35 32,35 33,30 37,28 41,29 45,32
48,37 49,44 47,49 42,53 36,54 31,51 30,47 30,40 39,40 39,53
39,40 30,40 60,61 63,63 65,62 65,66 72,66 72,61 73,62
```

Each digit below is the number of samples in one received parent, in delivery order. Split the move list accordingly to recover every group. Its last coordinate was the parent coordinate. All flattened lists matched the sent coordinates exactly, including revisits. The reference had 28 separate parents. Differences count pixels with any channel different from the corresponding reference in the active cel and the main Canvas2D viewport. One correctness run per case.

| Tool | ms | Before groups | After groups | Before cel / viewport | After cel / viewport |
| --- | ---: | --- | --- | ---: | ---: |
| Pencil | 10 | `111111111111111112111111111` | `211111111111111111111111111` | 11 / 11 | 0 / 0 |
| Pencil | 2 | `212212122121211212` | `2121121212121212112` | 108 / 101 | 0 / 0 |
| Eraser | 10 | `21111212111111211112111` | `111111121212121212112` | 54 / 48 | 0 / 0 |
| Eraser | 2 | `221212122121211221` | `1212121211222112121` | 119 / 112 | 0 / 0 |

For deterministic replay, send seven synthetic moves, each exposing the next four points through getCoalescedEvents. Before the fix, pencil differed by 219 / 202 and eraser by 219 / 200. Sending only the first 27 moves separately and delivering the final point exclusively on release missed 1 / 1 for each tool. All four comparisons matched after the fix.

Firefox 146.0.1 and WebKit 26.0 also matched their respective sequential references on both tools for fixed groups, empty and absent APIs, release-only endpoints and cancellation after grouped input. These were controlled event lists, not measurements of native coalescing frequency. One undo returned to the original and one redo restored the result for every checked stroke. No page exceptions or error-level console messages were recorded. Pen and touch coverage is simulated. Physical devices, cross-window drags and samples the browser never delivered are outside this check.

### Timing

Separate Chromium runs omitted pixel reads. Each speed and tool had one warm-up and three measured strokes per build, baseline first. Pool received parent events, nearest-rank p50/p90 in ms from the window capture listener to the window bubble listener. This includes logging and browser dispatch between listeners. It excludes work after the second timestamp and does not measure display latency.

| Tool | ms | Before parents | Before p50/p90 | After parents | After p50/p90 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Pencil | 10 | 73 | 3.0 / 3.3 | 77 | 2.9 / 3.1 |
| Pencil | 2 | 52 | 2.5 / 3.3 | 56 | 2.3 / 2.9 |
| Eraser | 10 | 75 | 2.9 / 3.2 | 75 | 2.9 / 3.3 |
| Eraser | 2 | 53 | 2.5 / 3.2 | 57 | 2.4 / 3.2 |

The 10 ms eraser p90 rose by 0.1 ms. Small sample size, varying coalescing and fixed run order limit the comparison. No speedup claim.

## Repeat the automated regression

From the project root with dependencies and Playwright Chromium installed, run serially. The browser test uses the default artwork size and a simulated pen to compare a grouped curve, reversal and release-only endpoint with the same path drawn point by point. The 256² comparison above is a separate local validation.

```sh
bun run check
bun run test --maxWorkers=4
bun run test:e2e --workers=4 --retries=0
```

## Stationary release and chorded exit

Repeated the following full-editor checks on main `add53ed`, the first input fix `3ffa947` and this follow-up. Each static build exposed the workspace for fixture setup, cell reads and history commands. Chromium 145.0.7632.6 ran in separate headless profiles at 1440×960. CDP mouse input generated trusted events. The horizontal wheel is a trackpad proxy. Physical trackpads, multi-button pens and touch hardware remain unverified.

Use a 256² document with four visible layers, a filled second layer active, 1:1 scale, pan (20,20) and canvas element origin (49,84). Repeat with a translucent pixel-perfect pencil and an eraser. Start at client (119,164) with the left button, move to (129,164) and keep it down. This changes 11 active-cell pixels. Read RGBA after two animation frames at each step. The counts below are cumulative differences from the starting cell and were identical for both tools.

| Continuation | main | First fix | Follow-up |
| --- | ---: | ---: | ---: |
| Horizontal wheel then stationary release | 11 | 31 | 11 |
| No wheel, release only at (149,164) | 11 | 31 | 31 |
| Right held after left release, inside move → exit | 30 → 70 | 11 → 67 | 11 → 11 |
| Left held through exit | 67 | 67 | 67 |

- Send a wheel event with delta (20,0) and wait 120 ms. Pan X becomes 0. Release at (129,164) without another move. The artwork point shifts from (60,60) to (80,60), still inside. The first fix converted stationary input through the changed viewport. Comparing the local release coordinates with the last accepted sample prevents this extension while preserving the distinct release-only control.
- For the chord, press right, release left, move to (109,169), exit at (44,174), then release right. Pointer ID stayed 1. The observed `type(button, buttons)` sequence after the initial drag was `pointermove(2,3)`, `pointermove(0,2)`, `pointermove(-1,2)`, `pointerleave(-1,2)`, `pointerup(2,0)`. The first release generated a move. The first fix filtered that move and subsequent movement but still drew unconditionally on exit. Exit now ends the stroke and draws the exit point only while the original button is held. The control exits directly at (44,174).
- For each case one undo restored the initial cell with no undo remaining. One redo reproduced the final cell and displayed canvas byte for byte. Compare the wheel case to its own panned view. The component tests separately exercise synthetic grouped moves across a viewport change, both button orders, normal exit and unrelated pointer IDs.

To repeat the deterministic checks, run `node_modules/.bin/vitest run src/lib/canvas/PixelCanvasView.svelte.test.ts -t 'freehand pointer samples'`. The four failing cases on the first fix covered two tools and two button orders.
