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
- Allow read-only export of recoverable open drawings when one reference fails
  to decode. Preserve the entire workspace across retry and restart.
- Distinguish an IndexedDB upgrade blocked by another window from normal
  startup. Continue automatically when the connection closes.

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
  editor until retry succeeds. Offer a separate export-only view if pixels
  remain readable.

### Verification

Chromium opened drawings created in both the 92e86b4 and updated production
builds. Tested ABC and BAC for drafts, saved open drawings and closed drawings
from My Works. A was the initial frame at 160 ms, B was 80 ms and C was 240 ms.
Both sets of six preserved IDs, times, active pointers and cel pixels through
a new stroke and another reload. Other document records were unchanged.
A separate transient invalid active layer prevented input and left both
IndexedDB stores unchanged through retry. No user drawings were accessed.

### Pre-merge review follow-up

At 69ecad6 a corrupt reference in one draft blocked all drawings, and a
pending V6 connection left the V7 editor blank during an upgrade.

- P1 — `src/lib/session/session-recovery.ts` reads the open drawing IDs in
  workspace order. It reconstructs pixel layers independently without decoding
  references, which never contribute to pixel outputs. The storage connection
  closes before `RecoveryExports.svelte` offers previews and existing export
  formats. There is no partial workspace, editing surface or save loop.
  Recovery does not repair unreadable pixels or produce editable backups.
- P2 — `SessionStorage.open` reports the actual upgrade block and release.
  Only the blocked state asks the user to save in other windows and close
  them. The original open request continues without a reload.

Both new Chromium reproductions failed before the fix. The regression tests
in `e2e/editor/session-recovery.test.ts` verify downloaded PNG pixels, both
stores including reference bytes across retry, an ordinary pending open,
and restoration after a real V6 connection closes. A separate production
run with an isolated persistent profile confirmed identical records after
the debounce interval and a full browser restart. The original ABC/BAC
matrix passed again for existing and new drawings.

The recovery test now advances Playwright's clock through the full browser
timeout range before reading both stores. In an isolated copy, a deliberately
scheduled 90-second workspace save dropped the damaged tab. The old 3.2-second
wait missed it. The new check caught it in all three runs and passed three
times on the unchanged recovery path.
