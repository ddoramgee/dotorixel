# Web progress

[Track rules](progress.md) · [Web queue](todo.md#ordered-plan)

## Currently Working On

None.

## Paused or blocked

1.3 — [SHARED-003](../issues/SHARED-003-document-validation.md). Once policy review is authorized, use WEB-006 and WEB-007 to establish size and resource criteria during that review. Implementation requires separate approval and has not started.

## Last Completed

[WEB-014 — Preserve history on failed reference imports](../issues/WEB-014-reference-redo.md) on `ddoramgee/web/fix-reference-redo` — Web 1.3 follow-up. Failed saves preserve both history branches and pending edits. [Review follow-up](../issues/WEB-014-reference-redo.md#late-writes-and-stroke-ownership) covers concurrent writes, publication failures and strokes across tab changes. [Delayed closes](../issues/WEB-014-reference-redo.md#delayed-tab-closes) keep the requested tab identity. [Canvas removal](../issues/WEB-014-reference-redo.md#canvas-removal-during-a-stroke) finishes the active stroke. Local commits pending integration.

[WEB-010 follow-up](../issues/WEB-010-editor-composite.md#full-composition-follow-up) on `ddoramgee/web/blend-copy` — Full composition now copies eligible RGBA pixels directly. Rust tests cover every alpha pair and hidden RGB. Local commit pending integration.

[WEB-012 — Preserve fast pencil and eraser strokes](../issues/WEB-012-stroke-fidelity.md) merged in [PR #405](https://github.com/ddoramgee/dotorixel/pull/405). [Editor checks](../docs/research/web-012/README.md) matched sequential strokes with full composition at 256². Stationary releases after panning and exits after releasing the drawing button add no pixels. The product limit is unchanged.

The [WEB-009 through WEB-011 studies](../docs/research/web-009-011.md) informed the input fix. Partial composition remains experimental. Keep both local research tags until the related product and design decisions are settled.

## Next Up

- Use a new Web branch from current main after policy review is authorized. Review SHARED-003 compatibility, limits and failure behavior before authorizing implementation. Keep 1.3 open.
