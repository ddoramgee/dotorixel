# WEB-008 — Repeating transparency checker in the Web editor

[Issue](../../../issues/WEB-008-checker-pattern.md) · [Renderer](../../../src/lib/canvas/renderer.ts) · [Browser driver](../../../experiments/web008/check.mjs) · [Report](../../../experiments/web008/report.mjs)

WEB-007 (67ca96f on the separate study branch) found that checker submission dominated many drawing calls. This change retains the normal 256-pixel limit, full composition and the layer/overlay order. It replaces only the background loop in the usual path. It has no dependency on the experiment branch.

## Product behavior

The existing checker drawing rules paint an offscreen tile at the rounded effective pixel size. Below 8px, the period spans two art pixels in each direction. From 8px up, each art pixel contains four checks, with the extra pixel of an odd split on top and left. The destination is already translated by the rounded pan, so the pattern follows the art origin. The filled rectangle ends exactly at the artwork edges.

Recreating the tile per paint avoids retaining contexts or stale zoom state. The tile is limited to 512px per side (1 MiB of nominal RGBA). A 1×1 drawing can reach 8192px per pixel at maximum zoom. Rather than allocating a 256 MiB tile there, use the original direct drawing path. Also use it when the tile context or pattern is unavailable or pattern creation raises InvalidStateError. This threshold limits scratch space only. No document, zoom or storage policy changed.

## Browser comparison

Apple M2, 16 GiB, macOS 27.2.1, Playwright 1.58.2, Node 22.12.0, local Vite development editor with normal release WASM. Headless desktop engines at 1280×800, device scale 1. The harness serves the original renderer from local commit a66dd97 or the changed file through the same Vite transform, with identical timing probes. Each run has a fresh browser context. The app's resize preserves its old camera scale. For controlled sizes, the driver resizes via the UI, waits for persistence, sets only the test profile's stored camera to a centered default scale, and reloads the real editor. No personal profile is opened.

| Raw observations | Before/after checks |
| --- | --- |
| [Chromium 145.0.7632.6](chromium.json) | 24/24 matched |
| [Firefox 146.0.1](firefox.json) | 24/24 matched |
| [WebKit 26.0](webkit.json) | 24/24 matched using fresh persistent profiles |

Each pair compares SHA-256 of the complete editor canvas RGBA, dimensions and camera within one engine. A screenshot hash also includes the selection overlay with animations disabled. Checks cover grid off/on, maximum zoom and reset, pointer drawing, undo/redo, blank frame, looping playback and pause, effective sizes 7/8/9 and 2px, zooming through the threshold, panning, zooming back, center guides, selection and dismissal, and a half-transparent blue reference PNG. The driver waits for playback to show the drawn frame and verifies that pause restores the blank frame. Undo and selection dismissal must restore their prior canvas hashes. The comparison covers sampled states, without a continuous guarantee against transient artifacts.

An earlier WebKit ephemeral context showed an auto-save failure importing the reference on the baseline. A fresh disk-backed Playwright profile completed the same import and comparison on both versions. The storage cause was not isolated or changed. These are browser engines running on a real desktop Mac. Mobile devices, iPad, shipping Safari, physical displays, high-DPI scaling, GPU memory and sustained interaction were not measured.

## Chromium pointer timings

Median / nearest-rank p90 in milliseconds. One warm-up pair (round 0), then six alternating pairs, 16 pointer moves per size per trial, giving 96 retained samples per size and version. Within each trial draw on 64² then 256² with a single Pixel Layer. The sizes cover the sub-checker and low-zoom paths while keeping the displayed art roughly 512px square. The pointer crosses 160 CSS pixels in 10px steps with alternating vertical offsets of 0 and 20px. Context startup, resizing, pointer down/up and settling frames are excluded.

| Artwork and effective scale | Checker before | Checker after | Renderer before | Renderer after |
| --- | --- | --- | --- | --- |
| 64² at 8px | 1.50 / 1.60 | 0.00 / 0.10 | 1.50 / 1.70 | 0.10 / 0.20 |
| 256² at 2px | 14.50 / 15.40 | 0.00 / 0.10 | 14.70 / 15.60 | 0.40 / 0.60 |

Checker timing surrounds renderCheckerboard including tile creation. Renderer timing spans clearRect through restore in renderPixelCanvas, including the composite read and raster submission. There is no forced pixel readback in speed trials. Zeros reflect timer resolution. These measurements describe synchronous CPU work during a real UI stroke. They exclude input handling, reactive scheduling, GPU completion and presentation. They cannot establish a display frame rate or production-bundle latency.

## Reproduce

From the repository root with dependencies and matching Playwright engines installed, keep port 5198 free. The driver starts and closes its own local server. The original commit must be available locally.

```sh
bun run wasm:build
out=$(mktemp -d)
node experiments/web008/check.mjs "$out"
node experiments/web008/report.mjs "$out"
node experiments/web008/report.mjs docs/research/web-008
```

The optional last argument to check.mjs selects one engine (chromium, firefox or webkit). The report checks both archived hash sets and sample dimensions before computing timings.
