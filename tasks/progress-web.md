# Web progress

[Track rules](progress.md) · [Web queue](todo.md#ordered-plan)

## Currently Working On

None.

## Paused or blocked

1.3 — [SHARED-003](../issues/SHARED-003-document-validation.md). The design review on `ddoramgee/web/shared003-contract` selects experimental B2 0.2 for the first validation prototype, with B1 as the benchmark control. The [initial profile](../docs/notes/document-validation-draft.en.md#initial-validation-profile) keeps 256 px per axis. The [Web-owned B2 0.2 fixture pack](../fixtures/document-exchange/b2-0.2/README.md) is prepared on `ddoramgee/web/shared003-fixtures`. Next, confirm the shared pack with Apple and use it in the Rust prototype and both adapters once implementation is authorized. Keep 1.3 open through validation and failure-isolation verification.

## Last Completed

[WEB-015 — Independent web drawing storage](../issues/WEB-015-reference-exit.md) — Web 1.3 follow-up, merged in [PR #412](https://github.com/ddoramgee/dotorixel/pull/412). [Release checks](../docs/notes/web-storage.en.md#release-review) cover reference-only restarts, isolated recovery, late edits, upgrades and overlapping exits. Existing V7 drawings stay in the old database and do not appear automatically.

1.3 — [WEB-013 research summary](../issues/WEB-013-canvas320.md) on `ddoramgee/web-canvas-research-integration`. The [measurements and independent proposals](../docs/research/web-013.md) inform the prototype profile and follow-up device checks. [Restore the full study](../docs/research/web-013.md#archive) from the remote tag `archive/web-013`. Keep 256 px per axis.

[WEB-014 — Preserve history on failed reference imports](../issues/WEB-014-reference-redo.md) on `ddoramgee/web/fix-reference-redo` — Web 1.3 follow-up. Failed saves preserve both history branches and pending edits. [Review follow-up](../issues/WEB-014-reference-redo.md#late-writes-and-stroke-ownership) covers concurrent writes, publication failures and strokes across tab changes. [Delayed closes](../issues/WEB-014-reference-redo.md#delayed-tab-closes) keep the requested tab identity. [Canvas removal](../issues/WEB-014-reference-redo.md#canvas-removal-during-a-stroke) finishes the active stroke. Merged in [PR #408](https://github.com/ddoramgee/dotorixel/pull/408).

[WEB-010 follow-up](../issues/WEB-010-editor-composite.md#full-composition-follow-up) on `ddoramgee/web/blend-copy` — Full composition now copies eligible RGBA pixels directly. Rust tests cover every alpha pair and hidden RGB. Merged in [PR #407](https://github.com/ddoramgee/dotorixel/pull/407).

[WEB-012 — Preserve fast pencil and eraser strokes](../issues/WEB-012-stroke-fidelity.md) merged in [PR #405](https://github.com/ddoramgee/dotorixel/pull/405). [Editor checks](../docs/research/web-012/README.md) matched sequential strokes with full composition at 256². Stationary releases after panning and exits after releasing the drawing button add no pixels. The product limit is unchanged.

The [WEB-009 through WEB-011 studies](../docs/research/web-009-011.md) informed the input fix. Partial composition remains experimental. Keep both local research tags until the related product and design decisions are settled.

## Next Up

- Coordinate the [SHARED-003 fixture pack](../fixtures/document-exchange/b2-0.2/README.md) with Apple and, once authorized, start the validation prototype before Web 1.4 export and 1.5 import UI. Complete the [verification gates](../docs/notes/document-validation-draft.en.md#before-product-approval) before product approval.
