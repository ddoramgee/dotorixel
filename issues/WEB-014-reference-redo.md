---
title: Preserve history when saving a reference layer fails
status: done
created: 2026-12-29
track: web
---

## Problem

Web 1.3 follow-up to [SHARED-003](SHARED-003-document-validation.md). Undoing a failed reference import replaces the existing redo branch with the rejected PNG.

## Acceptance

Exercise the editor file input, undo and redo, and IndexedDB persistence across retry and reload. Failed imports must leave prior edits and history intact. A saved import replaces the redo branch in one step. Protect concurrent edits and other tabs. Web only. Apple and shared contracts stay unchanged.

## Results

| File | Description |
|---|---|
| `src/routes/editor/+page.svelte` | Send decoded images to the session and report failures without undoing a user edit. |
| `src/lib/session/session.ts` and `auto-save.ts` | Serialize the candidate write with ordinary saves. Retry from live state and keep any pending debounce. |
| `src/lib/canvas/editor-session/tab-state.svelte.ts` and `document-change-journal.svelte.ts` | Stage placement and source in an isolated tab. After storage succeeds, apply the saved layer ID once to the latest target after any live stroke. |
| `e2e/editor/layers.test.ts` | Abort one document write and verify redo restores the previous stroke through reload. |

### Verification

On 891ed0e the redo produced two layers instead of one. The regression now passes. In Chromium 145, 18 isolated runs from a local investigation (`f668850`, unpublished) compared actual history steps and separate reloads against corrected expectations. New and replacement imports preserved C and D after aborts. Successful imports replaced that branch with one reversible step.

Another 16 runs covered the 100-entry limit, delayed success and abort notifications, live and completed strokes, switching tabs, exit writes, pending changes and scheduled retries after two aborts. The storage fault was an explicit IndexedDB abort. No memory policy, shared contract or Apple behavior changed.

## Late writes and stroke ownership

Review follow-up on 56a4c4a. All three cases reproduced before their fixes. Seven session regressions in `src/lib/session/reference-import.test.ts` cover these paths.

- Zoom alone left the render version unchanged. An exit save or another tab's discard wrote the old layer before the import response arrived. AutoSave now queues a fresh read when a bypassing write includes the candidate document. Uncontested imports keep their single write.
- An injected exception before applying the saved layer left the candidate in storage. The session now marks the live document dirty on publication failure so the recovery write and retry use the original. This covers failure before mutation. A failed recovery still needs a successful retry before storage matches memory.
- Switching or closing tabs stranded the old stroke and blocked the save queue. Leaving a tab now finishes its stroke at the last sample. The input pipeline ignores subsequent samples and completion events for that stroke on the other tab. Disposal closes storage after the queue drains.

Chromium checks repeated the previous 34 cases and added seven per import mode (new and replacement). Zoom plus exit or discard retained the new PNG and placement after reload. The failure cases recovered the original pixels, reference, placement and history, including after an aborted recovery and manual retry. Tab changes during a stroke allowed the other tab to save and reopen. Tests used isolated storage, delayed transaction events and injected errors. Process termination between writes and real memory exhaustion were outside this check.

## Delayed tab closes

Review B on 7b7a17f. With saved A, unsaved drawing B and blank C, holding the completion notification for B's stroke save and clicking Close A twice closed B without confirmation. B's painted pixel was still present in IndexedDB immediately after the incorrect close. The next workspace save removed the unsaved record, and only C reopened. Concurrent requests to close A and C left C open. Closing A while B's prompt was visible redirected Save or Delete to C.

The page now tracks pending close requests by tab, reserves the last tab and looks up the current position at the moment of removal. The save prompt carries the document ID. A tab that gained artwork while its close was waiting needs confirmation. Four Chromium regressions in `e2e/editor/close-tabs.test.ts` exercise the real close buttons and check tab order, stored pixels and reload, including reopening B from Saved Works after Save.

## Canvas removal during a stroke

Review A on 5abb6c2. Removing the canvas before pointer release left the drawing tab's history baseline open. Normal saves could still run, but a reference import waiting for the stroke held the whole save queue. This affected imports started both before and after removal.

`PixelCanvasView` now uses the interaction's existing blur policy on destruction. A started stroke ends once at its last sample. The component regression checks late release and cancellation. Three editor tests hold the mouse down while activating Colors or Settings with Enter or resizing from 1023 to 1024 pixels. They then import through the file chooser and undo the import and stroke separately.

An isolated Chromium check also exercised the reverse resize, delayed reference write completion and edited the inactive document through its tab API without switching tabs. Across four transitions and three import timings, the original stroke, both documents' pixels and any imported reference survived history traversal and reload after the fix. Physical touch and pen behavior remain outside this check.
