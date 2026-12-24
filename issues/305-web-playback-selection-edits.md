---
title: Web playback stops on selection nudge and paste
status: done
created: 2026-12-24
---

## Problem Statement

The [288 review](288-apple-playback-controller.md) identified two keyboard edits
that could leave a live Floating Selection hidden under the Playhead composite.
Apple addressed both in PR #376. In Chromium on `ac3eedc`, looping two frames
and pressing ArrowRight on a Marquee or pasting a cut selection exposed Done
while the transport still showed Pause. Neither destination showed the painted
pixel until playback was paused manually.

## Results

| File | Change |
|------|--------|
| `src/lib/canvas/editor-session/tab-state.svelte.ts` | Stop playback when a Floating Selection preview changes. Reject zero movement before lifting pixels. |
| `src/lib/canvas/editor-session/tab-state.svelte.test.ts` | Keep playback running for missing selections, zero movement, mismatched clipboard size and Reference Layers. |
| `e2e/editor/selection.test.ts` | Verify each shortcut reveals the painted pixel immediately, Done preserves it and one undo restores the prior pixels. |

### Key Decisions

Use the selection lifecycle's change result so rejected edits leave the clock
running. A zero nudge needs an earlier check because lifting can occur before
the lifecycle reports an unchanged offset.
