---
title: Web stroke auto-save — store a finished stroke without the debounce
status: done
created: 2026-12-23
---

## Problem Statement

A stroke reached IndexedDB only after a 3-second debounce. Refreshing or closing
the browser tab before that relied on the save at unload, which often did not
finish. [007](007-session-persistence.md) scenario 5 expects that stroke to survive.
Against a production build of `e0031ad`, an immediate exit lost it in 45 of 60 attempts.

## Solution

- A stroke that changed the document starts a save as it ends. Pointer samples
  never write.
- Saves never overlap. Strokes, the debounce timer, and flushes that arrive
  during a save share one follow-up, which records the latest state.
- A failed save keeps its changes pending for the next save.
- A cancelled or no-change stroke does not rewrite its document, so the
  modification time and the saved-work order stay as they were.
- The saves at `beforeunload`, `visibilitychange`, and unmount remain.

Out of scope: warning UI, the Apple shell, reference-image tests, and CI.

## Results

| File | Description |
|------|-------------|
| `src/lib/session/auto-save.ts` | Stroke lifecycle, serialized saves with one shared follow-up, `whenIdle()` |
| `src/lib/session/session-storage.ts` | `writeSession()` and `updateDocument()`, each in one transaction |
| `src/lib/session/session-persistence.ts` | Builds the records and delegates the write |
| `src/lib/session/session.ts` | `dispose()` closes storage after requested saves finish |
| `src/lib/canvas/editor-session/dirty-notifier.ts` | `markStrokeInProgress`, `commitStroke`, `discardStroke` |
| `src/lib/canvas/editor-session/document-change-journal.svelte.ts` | Reports the History verdict at stroke end |
| `e2e/editor/stroke-autosave.test.ts` | Early save and reload, no writes while drawing, interrupted shape |

### Key Decisions

- The History comparison at stroke end decides whether a stroke changed the
  document. A cancelled shape restores its pixels and is discarded; a cancelled
  freehand stroke keeps its pixels and is saved.
- Starting the save at stroke end was not enough. A first version read the stored
  records before writing them and still lost 19 of 40 immediate exits. The write
  and its commit are now requested before the save first yields. The `saved` flag
  and creation time come from the last read, are checked against the replaced
  record, and are corrected if another browser tab changed them.
- The exit flush also waits for a running save, as serialization requires.

### Validation (2026-12-23)

Baseline `e3a46f2`, result `cd3389a`. Local Chromium against `vite build` output,
isolated contexts, no retries. Screen and database agreed in every attempt.

| Latest stroke lost | Before | After |
|---|---|---|
| Immediate exit, 1 worker | 16/20 | 0/20 |
| Immediate exit, 8 workers | 30/40 | 0/40 |
| Exit after a confirmed save, both worker counts | 0/60 | 0/60 |
| Supplementary: exit without the on-screen check | 32/40 | 0/40 |
| Supplementary: one stroke on 64, 128, 256 px works | 16/60 | 0/60 |
| Supplementary: three clicks back to back on a new work | 11/20 | 1/20 |

Twenty rapid strokes, three runs each. Times are median / 95th percentile in ms.

| Work | Document writes before → after | Pointer-up handler before → after |
|---|---|---|
| 16 px, 1 tab | 1 → 13 (7 strokes changed nothing) | 0.2 / 0.8 → 0.7 / 1.0 |
| 256 px, 1 tab | 1 → 20 | 0.1 / 0.4 → 0.5 / 0.8 |
| 256 px, 8 tabs | 1 → 20 | 0.1 / 0.3 → 1.0 / 2.4 |
| 256 px, 8 tabs, 3 layers × 8 frames | 1 → 20 | 0.4 / 1.1 → 14.2 / 23.3 |

Vitest 1757 passed, E2E 161 passed, `bun run check` 0 errors.

### Notes

- **Remaining loss.** When a stroke ends while the previous save is still running
  and the page goes away at once, that stroke can be lost (1/20 above, 5/20 in an
  earlier pilot of the same logic).
- **Other edits still debounce.** Undo, clear, transforms, and layer or frame
  changes wait 3 seconds or for the exit flush.
- **No automatic retry.** A failed save waits for the next change or flush. It is
  logged to the console, not shown to the user.
- **Cost of a save.** Each save copies the pixels of every open tab, changed or
  not. Copying only changed documents would remove most of the 14 ms above.
- One run with 8 tabs had a cluster of slow frames, up to 283 ms. Four more runs
  per build stayed at or below 50 ms; the cause was not established.
- The WASM build is blocked by an unaccepted Xcode license on this Mac. Both builds
  used the same existing `wasm/pkg`; the Rust sources are identical.
- Not covered: other browsers, mobile, crashes, power loss, and storage-full errors
  from a real browser.
