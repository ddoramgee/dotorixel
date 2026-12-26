---
title: Localize automatic artwork and layer names at display time
status: done
created: 2026-12-27
track: web
---

## Problem Statement

A new Korean drawing mixes Layer 1 and 레이어 2. Stored strings cannot distinguish
generated names from user input. Apply the December 27 naming decision independently
on Web. Apple tracks the same behavior in APPLE-001.

## Acceptance criteria

- Localize automatic titles, pixel layer numbers and unnamed references across en, ko and ja.
- Preserve file names, explicit input and all unmarked names across restore.
- Retain identity through reorder, deletion and history. Check save, tabs, browsing and accessibility.

## Results

| File | Description |
| --- | --- |
| `src/lib/canvas/automatic-names.ts` | Render automatic names and skip exact collisions across all supported locales. |
| `src/lib/canvas/editor-session/` | Allocate open-tab numbers and keep automatic layer identities by ID across history. |
| `src/lib/session/` | Carry optional title number and layer metadata in V7, summaries and recovery. |
| `src/lib/ui-editor/` | Preserve untouched defaults, treat any input as literal and localize tab labels. |
| `e2e/editor/` | Exercise reload, save, browsing, accessible names and reference imports. |

### Key Decisions

- Missing metadata always means literal. Existing strings remain readable without a database upgrade.
- Only live layer IDs are persisted. Removed IDs remain in the tab for undo and redo.
- Title numbers start at one across open tabs. Pixel numbering starts at the existing document counter.
- No shared core, binding or portable format changes. File exchange remains unverified.

### Verification

- `bun run check` reported no errors or warnings.
- `bun run test` passed 1,799 tests in 101 files. Fake IndexedDB covered unmarked
  Layer 1 and 레이어 2 alongside a new 레이어 3, then Layer 3 on English restore.
  History tests compared IDs after reorder, delete, undo and redo.
- `bun run test:e2e auto-names layers.test.ts workspace.test.ts session-recovery.test.ts --workers=3 --reporter=line`
  passed 32 Chromium cases. Korean to Japanese reload covered automatic names.
  English to Korean covered saved defaults versus retyped Untitled 1 and reference
  files with missing, default-looking and whitespace-padded names.
