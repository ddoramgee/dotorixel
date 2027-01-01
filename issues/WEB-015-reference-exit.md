---
title: Preserve overlapping web edits in independent versioned storage
status: done
created: 2027-01-02
track: web
---

## Problem

Web 1.3 follow-up to [WEB-014](WEB-014-reference-redo.md). A replacement can commit while the editor still shows the previous reference. In the [regression](../e2e/editor/reference-exit.test.ts) from local commit `838d62f`, another connection saw the 4 × 4 blue PNG at (6, 6). A stroke followed by reload kept the pixel but reverted to the 8 × 4 red PNG at (4, 6) on `cda739e`. The departing page could disappear before a corrective write ran. Matching only a reference ID also failed to protect another editor's pixels.

## Decision

The owner withdrew the V7 compatibility requirement. Start the web editor like a new installation with its own IndexedDB database. Leave prior databases untouched. Keep the current canvas limits, Apple storage and portable file decisions unchanged.

## Acceptance

- Reopen a committed import or replacement with its exact PNG, placement and subsequent edits, including an unfinished stroke or Redo submitted before the page closes. Preserve the live drawing and history on failure.
- Keep unrelated tabs, selection and saved names intact across overlapping writes. A competing edit must remain available for review, including the first stroke on a blank closed elsewhere.
- Require the observed version before deletion or collection. Retain a recovery source until a specific destination version has been read back, hydrated and confirmed. Allow another copy after an interrupted destination changes or disappears.
- Fail normal restore on damaged data. Let the user explicitly open readable drawings and preserve damaged work for retry. Leave V7 data and the 256 px ceiling unchanged.

## Results

- [Session storage](../src/lib/session/session-storage.ts) submits changed Cels, references, version receipts and tab changes together. A pending replacement follows its committed receipt even if the editor never receives completion.
- [Reference exit checks](../e2e/editor/reference-exit.test.ts) exercise reload, close, live strokes, sibling tabs, abort, quota and reversible publication through the real editor.
- [Two-window checks](../e2e/editor/concurrent-session.test.ts) cover explicit retention, concurrent close, view changes, competing strokes, deletion, deferral and retrying an independent copy.
- [Persistent Chromium profile check](../e2e/editor/storage-restart.test.ts) compares stored data across a full browser restart after an identical retry.
- [Storage contract and verification](../docs/notes/web-storage.en.md) record the replacement coverage, first failures, final checks and remaining resource questions.

See the [PR review checks](../docs/notes/web-storage.en.md#pr-412-review) on `ddoramgee/web/storage-next`. Integration and release remain separate.

### Release review

| File | Result |
| --- | --- |
| [Drawing records](../src/lib/session/drawing-records.ts) and [Cel storage](../src/lib/session/cel-storage.ts) | Preserve reference-only drawings. Check resolved imports, slot identity, bytes and timing. Bound individual Cel values. |
| [Session storage](../src/lib/session/session-storage.ts) and [version store](../src/lib/session/version-store.ts) | Isolate damaged openings, verify copies before releasing recovery sources, interrupt collection on saves and detach unchanged media. Guard the preview layout and coordinate upgrades. |
| [Editor](../src/routes/editor/+page.svelte) and [blank detection](../src/lib/canvas/blank-detection.ts) | Finish the target interaction and save late changes before closing. Only a default automatic blank qualifies for silent removal. Keep export available after disconnection. |
| [Reference bounds](../src/lib/reference-images/image-bounds.ts) | Preflight compressed input and validate decoded dimensions and RGBA cost. |
| [Release checks](../docs/notes/web-storage.en.md#release-review) | Compare the initial failures, durable bytes after restart and remaining rollout limits. |

The new web database leaves prior V7 drawings in place. They do not appear automatically. Explain this change before rollout. The release checks used disposable profiles only.
