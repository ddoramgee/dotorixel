---
title: Restore reordered frames and protect drawings on session failure
status: done
created: 2026-12-26
track: web
---

## Problem Statement

Reordering the initial frame behind another frame makes the web loader reuse
the nil UUID twice. Reload then silently falls back to an editor that loses new
strokes. Opening the closed drawing from My Works also fails. Found during
1.1, tracked independently. Only the web loader and session are affected.

## Acceptance criteria

- Open existing ABC and BAC drawings on reload and from My Works with the same
  frame identities, order, durations, active pointers and every layer's cels.
- Edit, save and reload again while preserving other tabs.
- Independently fail restoration. Keep existing storage intact and prevent
  drawing without persistence. Offer an actionable recovery path.

## Results

| File | Description |
|------|-------------|
| `wasm/src/lib.rs`, `src/lib/canvas/wasm-backend.ts` | Seed the builder and first cel with the persisted frame ID. Restore durations by ID. |
| `src/lib/session/session-persistence.ts`, `src/lib/session/session.ts` | Propagate read and hydration errors and close storage on startup failure. |
| `src/routes/editor/+page.svelte`, `messages/{en,ja,ko}.json` | Gate editing until startup succeeds and offer a localized reload action. |
| `e2e/editor/frames.test.ts`, `e2e/editor/session-restore.test.ts` | Exercise reorder, reload, subsequent edits and recovery from a transient read failure. |

### Key Decisions

- Keep the existing web schema and shared core. The web binding uses the existing
  grid constructor so the nil UUID can appear anywhere, or be absent.
- Supersede the silent blank fallback for startup errors. An incomplete workspace
  could overwrite tab order and per-tab references. Skip genuinely missing records
  as before, since another tab can delete them. If a read throws, pause the whole
  editor until retry succeeds. Persistent corruption may require separate recovery.

### Verification

Chromium opened drawings created in both the 92e86b4 and updated production
builds. Tested ABC and BAC for drafts, saved open drawings and closed drawings
from My Works. A was the initial frame at 160 ms, B was 80 ms and C was 240 ms.
Both sets of six preserved IDs, times, active pointers and cel pixels through
a new stroke and another reload. Other document records were unchanged.
A separate transient invalid active layer prevented input and left both
IndexedDB stores unchanged through retry. No user drawings were accessed.
