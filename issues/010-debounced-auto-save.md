---
title: Debounced auto-save with dirty tracking
status: done
created: 2026-04-06
parent: 007-session-persistence.md
---

## What to build

Replace the beforeunload-only saving (from issue 008) with proactive auto-save. Track which tabs have changed since the last save (dirty flags), and flush dirty data to IndexedDB after a debounce interval (3–5 seconds of inactivity). Keep `beforeunload` and `visibilitychange` as safety nets for immediate save when the page is closing or becoming hidden.

This ensures that work is preserved even if the browser crashes or the mobile app is killed (no unload event fires). Only dirty documents are written, avoiding unnecessary IndexedDB writes for unchanged tabs.

The last-write-wins behavior for multiple browser tabs (PRD scenario 7) is a natural consequence of this design — no special handling needed.

## Acceptance criteria

- [x] Dirty flag set when canvas changes (draw, resize, clear) or workspace structure changes (tab add/close/reorder)
- [x] Debounce timer flushes dirty data to IndexedDB after 3–5 seconds of no new changes
- [x] Only dirty documents are written — unchanged tabs are skipped
- [x] `beforeunload` triggers immediate save (flushes pending dirty data)
- [x] `visibilitychange` (hidden) triggers immediate save for mobile Safari coverage
- [x] Multiple rapid changes within the debounce window result in a single write
- [x] Dirty tracking tested: flag set on change, cleared after save
- [x] Debounce behavior tested: rapid changes batched, timer reset on new change

## Results

| File | Description |
|------|-------------|
| `src/lib/session/auto-save.ts` | AutoSave class — debounce timer, per-document dirty tracking, flush for safety nets |
| `src/lib/session/auto-save.test.ts` | 7 behavior tests covering debounce, batching, flush, selective save, cleanup |
| `src/lib/session/session-persistence.ts` | Switched to stable document IDs; added optional `dirtyDocIds` for selective writes |
| `src/lib/session/session-persistence.test.ts` | Updated cleanup test to match stable ID semantics; added removed-tab cleanup test |
| `src/lib/canvas/editor-state.svelte.ts` | Added `documentId` field (auto-generated UUID, preserved on restore) |
| `src/lib/canvas/workspace.svelte.ts` | Passes restored `documentId` through to EditorState |
| `src/routes/editor/+page.svelte` | Integrated AutoSave; `$effect` watches `renderVersion` per editor for dirty detection |

### Key Decisions

- Stable document IDs instead of regenerating UUIDs on every save — enables per-document selective writes via IndexedDB `put()` upsert
- Canvas change detection via `$effect` watching `renderVersion` with a per-editor `Map` to avoid false positives on tab switches
- `flush()` tracks in-flight save promises (`#pendingSave`) to properly synchronize with async saves triggered by debounce timers

## Blocked by

- [008 — Single-tab session save & restore](008-single-tab-session-save-restore.md)

## Scenarios addressed

- Scenario 5: refresh immediately after drawing → beforeunload/visibilitychange saves latest state
- Scenario 7: two browser tabs → last-write-wins (last to save overwrites)

## Restore E2E follow-up (2026-12-24)

Five reload tests now poll the current workspace and active document in
one read-only transaction per attempt. The UI assertions after reload and
[304](304-web-stroke-autosave.md)'s immediate exit tests are unchanged.

In Playwright 1.58.2, an async predicate designed to succeed on call three
returned a handle containing `false` after one `waitForFunction` call.
The synchronous control and `expect.poll` over `page.evaluate` both took
three calls. Logging the original waits showed four false results despite
passing tests. Only the frame count check returned true.

Each revised check took seven reads in a logged run. The first stroke
had persisted both frames and the pixel with frame 2 active. A later read
showed frame 1 active with the pixel still on frame 2. Onion skin went
from one frame with the flag off to two with it on. The other three went
from no session to 500 ms, Pixel Perfect off and the moved window linked
to `restored.png`, respectively.

The first development probe timed out on three checks. The visible canvas
center differed from the document center and window positions were relative
to the overlay. The checks now compare painted pixel counts and colors per
cel and use overlay offsets. The restored pixel and window are still checked
at their original screen positions.

Local Chromium 145, Vite dev server, fresh WASM from `a605822`, isolated
contexts, ten repeats per test and zero retries. Peak concurrency uses
overlapping start times and durations in the Playwright results.

| Peak concurrent tests | Original passes | Revised passes | Original / revised elapsed |
| --- | --- | --- | --- |
| 1 | 50/50 | 50/50 | 52.0 s / 231.3 s |
| 8 | 50/50 | 50/50 | 28.7 s / 41.5 s |

Neither version failed or timed out in these repeats. The original eight-worker
run partly overlapped a separate probe. Timings are indicative and these
runs cannot establish a change in failure rate.

Full Chromium E2E passed 166/166 with eight workers and zero retries.
Vitest passed 1,773/1,773. `bun run check` and strict TypeScript checks
over the affected specs passed.
