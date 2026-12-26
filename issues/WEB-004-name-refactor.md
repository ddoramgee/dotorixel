---
title: Separate automatic layer name history from snapshot selection
status: done
created: 2026-12-27
track: web
---

## Problem Statement

Follow up on WEB-003 (PR #401). TabState needs names for undo and redo,
while saved documents only need automatic names for layers still present.

## Acceptance criteria

- Preserve pixel and reference names by ID through history and save only live entries.
- Keep existing storage, counters, collision rules across locales and title input behavior.

## Results

| File | Description |
| --- | --- |
| `src/lib/canvas/editor-session/tab-state.svelte.ts` | Keep deleted IDs in TabState's automatic name history for undo and redo. Select only current pixel and reference layer IDs for the existing snapshot field. |
| `src/lib/canvas/automatic-names.ts`, `src/lib/canvas/editor-session/workspace.svelte.ts` | Name the cross-locale number search explicitly for both layers and titles. |
| `src/lib/session/session-persistence.test.ts` | Check names and snapshot membership across deletion, reference replacement, undo, redo and reopening in another locale. |

### Notes

Storage fields, layer identity, numbering, save dialog behavior and the public save API remain unchanged.
Verified with `bun run check`, `bun run test` (1,804 passed) and 55 Chromium tests
covering automatic names, layers, references, workspace, autosave, recovery and restore.
