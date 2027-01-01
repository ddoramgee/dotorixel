# Web progress

[Track rules](progress.md) · [Web queue](todo.md#ordered-plan)

## Currently Working On

None.

## Paused or blocked

1.3 — [SHARED-003](../issues/SHARED-003-document-validation.md). The [B2 proposal](../docs/notes/document-validation-draft.en.md#why-try-b2-first) on `ddoramgee/web/b2-exchange-design` awaits policy review. Retain B1 as the control and alternative. Use WEB-006, WEB-007 and [WEB-013](../docs/research/web-013.md) to establish resource criteria. [Larger canvases](todo.md#canvas-memory-and-size-limits) remain a follow-up goal. Keep the current 256 px per-axis ceiling separate from the file format. Implementation requires separate approval and has not started.

## Last Completed

[WEB-015 — Independent web drawing storage](../issues/WEB-015-reference-exit.md) on `ddoramgee/web/storage-next` — Web 1.3 follow-up. [Release checks](../docs/notes/web-storage.en.md#release-review) cover reference-only restarts, isolated recovery, late edits, upgrades and overlapping exits. Existing V7 drawings stay in the old database and do not appear automatically. Local only, pending integration.

1.3 — [WEB-013 research summary](../issues/WEB-013-canvas320.md) on `ddoramgee/web-canvas-research-integration`. The [measurements and independent proposals](../docs/research/web-013.md) inform the pending policy review. [Restore the full study](../docs/research/web-013.md#archive) from the remote tag `archive/web-013`. Keep 256 px per axis.

[WEB-014 — Preserve history on failed reference imports](../issues/WEB-014-reference-redo.md) on `ddoramgee/web/fix-reference-redo` — Web 1.3 follow-up. Failed saves preserve both history branches and pending edits. [Review follow-up](../issues/WEB-014-reference-redo.md#late-writes-and-stroke-ownership) covers concurrent writes, publication failures and strokes across tab changes. [Delayed closes](../issues/WEB-014-reference-redo.md#delayed-tab-closes) keep the requested tab identity. [Canvas removal](../issues/WEB-014-reference-redo.md#canvas-removal-during-a-stroke) finishes the active stroke. Merged in [PR #408](https://github.com/ddoramgee/dotorixel/pull/408).

[WEB-010 follow-up](../issues/WEB-010-editor-composite.md#full-composition-follow-up) on `ddoramgee/web/blend-copy` — Full composition now copies eligible RGBA pixels directly. Rust tests cover every alpha pair and hidden RGB. Merged in [PR #407](https://github.com/ddoramgee/dotorixel/pull/407).

[WEB-012 — Preserve fast pencil and eraser strokes](../issues/WEB-012-stroke-fidelity.md) merged in [PR #405](https://github.com/ddoramgee/dotorixel/pull/405). [Editor checks](../docs/research/web-012/README.md) matched sequential strokes with full composition at 256². Stationary releases after panning and exits after releasing the drawing button add no pixels. The product limit is unchanged.

The [WEB-009 through WEB-011 studies](../docs/research/web-009-011.md) informed the input fix. Partial composition remains experimental. Keep both local research tags until the related product and design decisions are settled.

## Next Up

- Once authorized, use a new Web branch from current main to review [SHARED-003 adoption conditions](../docs/notes/document-validation-draft.en.md#before-adopting-b2), including integrity, independent edits, compatibility, separate limits and failure isolation. Keep 1.3 open.
