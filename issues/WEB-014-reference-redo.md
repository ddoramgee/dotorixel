---
title: Preserve history when saving a reference layer fails
status: done
created: 2026-12-29
track: web
---

## Problem

Web 1.3 follow-up to SHARED-003 and WEB-013. Investigation f668850 showed that undoing a failed import replaces the existing redo branch with the rejected PNG.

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

On 891ed0e the redo produced two layers instead of one. The regression now passes. In Chromium 145, 18 isolated runs based on f668850 compared actual history steps and separate reloads against corrected expectations. New and replacement imports preserved C and D after aborts. Successful imports replaced that branch with one reversible step.

Another 16 runs covered the 100-entry limit, delayed success and abort notifications, live and completed strokes, switching tabs, exit writes, pending changes and scheduled retries after two aborts. The storage fault was an explicit IndexedDB abort. No memory policy, shared contract or Apple behavior changed.
