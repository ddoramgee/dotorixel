---
title: Measure large game asset editing before setting exchange limits
status: done
created: 2026-12-27
track: web
---

## Investigation before Web 1.3

Measure Web editing and exchange on an isolated build. Preserve the normal 256 limit and performance guard. No product limits or Apple changes.

## Results

**Data integrity passed.** All 88 raw and hybrid downloads, including warm-ups, reopened with the expected edit. After cancelling previews and undoing the drag, the committed dot at (0,0) on the second Pixel Layer in zero-based Frame `floor(frameCount / 2)` survived undo and redo. Only its four RGBA bytes could change to opaque white. Independent Node expectations matched every Cel SHA-256 and the title, dimensions, numbering, ordered Layer IDs and properties, ordered Frame IDs and durations and active references.

**Failure isolation failed.** Rejecting a missing active Layer ID retained the edited fingerprint, active tab identity, tab count and undo/redo availability but stopped playback. This violates the [SHARED-003](SHARED-003-document-validation.md) draft boundary. Stage and validate the incoming Document before stopping playback or changing the workspace. Repeat the rejection during playback and verify uninterrupted playback, history, workspace and auto-save state. The probe did not verify complete history or persistent storage.

The draft resource estimates need review. See the [measurements and limits](../docs/research/web-005-007.md#web-006) and [local archive instructions](../docs/research/web-005-007.md#local-archive).
