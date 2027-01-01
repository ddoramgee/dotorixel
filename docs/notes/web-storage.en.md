# Web drawing storage

[WEB-015](../../issues/WEB-015-reference-exit.md) · 2027-01-02 · Web only

## Rollout

The web editor now uses IndexedDB `dotorixel-studio`, version 1. On first launch it starts exactly like a new installation, with an empty My Works library and a fresh workspace. It never opens, reads, migrates, upgrades or deletes the previous `dotorixel` database. Existing drawings in that database will be absent from this editor. Both databases may still count toward the same origin quota.

The 256 px per-axis ceiling, Apple storage, history limits and [single-document exchange decision](../decisions/single-document-exchange.en.md) stay unchanged. A standalone drawing needs no project. Storage keys and revision tokens are private to this browser.

## Commit and recovery

[The store](../../src/lib/session/version-store.ts) uses a stable drawing ID, a unique lifetime for each creation and a token for each content version. Wall clocks only supply display dates. A write enqueues all requests and calls commit before yielding. Transaction completion acknowledges the write. Any failed request or synchronous submission error aborts the batch.

| Store | Responsibility |
| --- | --- |
| versions, documents | Ordered small receipts identify the observed base and pending predecessors. Immutable manifests point to the frame and layer grid. |
| cels | Immutable RGBA bytes keyed by lifetime and Cel key. Validate the layer, frame and byte count when loading. Reuse unchanged keys. |
| originals, imports | Original Reference Layer blobs and separate commit receipts. Placement lives with the drawing. |
| workspace, actions | Shared editor state, per-tab views and version-specific selections. Open and close actions refer to a particular opening so a stale strip cannot silently undo another close. |
| keep, retired | Explicitly saved name and creation time, and deletion markers scoped to a lifetime. Recheck the observed version before destructive actions. |
| decisions, pins | Deferred reviews, copy destinations and the versions that active editors may still use. |

An exit cannot rely on another callback. While a reference import is pending, a new stroke can commit a manifest with both its current source and an eligible replacement descriptor. The import transaction creates its own receipt and original together. The [reader](../../src/lib/session/drawing-records.ts) uses the replacement only if that receipt exists. After an abort it uses the previous source. A committed receipt with missing required bytes fails restoration. Readable pixels remain available for export. A failed save stays pending until a successful retry of that work or an explicit discard.

The first successor of an observed head advances the drawing. A competing successor or late edit after deletion stays separate. Further edits on that branch advance the branch. The editor shows [Recovery](../../src/lib/ui-editor/ReviewWorks.svelte) at startup or after a local save and checks again when browsing My Works. Compare versions, export visible pixels, defer the decision or save and open a named copy. The copy transaction rechecks the two versions and records the destination atomically. A failed copy leaves the source available. There is no automatic pixel merge or live synchronization between windows.

## Storage and resource bounds

Restore reads small receipts plus the open drawings in one transaction. Browsing saved works composites the active frame of retained drawings without reading their originals. Recovery loads exceptional versions and their peers. The test inspector can read an entire synthetic database independently. Product code never bulk-loads all drawing bodies, Cels or originals.

A second transaction folds tab actions and retains heads, unresolved branches and pinned bases. It removes superseded manifests and unreferenced bytes by lifetime. A failed collection can be retried after a later save. Web Locks protect suspended writers and allow a subsequent open to reclaim abandoned pins. Without Web Locks, an abnormal exit can leave pins behind. Long-lived editors can also retain bases until disposal. Repeated edits do not require an unbounded snapshot history.

The current editor still snapshots dirty drawings in memory and compares Cel bytes. Catalog work scales with the number of receipts. A larger canvas or library needs further memory and latency measurements. Origin eviction, a browser kill before transaction commit, and hardware power loss are outside the restart guarantee.

## Replacement coverage

| Retired contract | Current evidence |
| --- | --- |
| Open and upgrade V1 through V7, normalize old fields and inline retention | [Storage tests](../../src/lib/session/session-storage.test.ts) keep each old database open, check its version and bytes after a same-ID write, and verify an empty new library. [Browser tests](../../e2e/editor/session-recovery.test.ts) keep an old connection open across startup. |
| V1–V3 pixels, saved metadata, counters and detached layers | Current single-layer and multi-layer round trips, mutation after submission, explicit retention, stale writes, public ID reuse and deletion checks in the storage tests. |
| V4 underlay, V5 marquee, V6 grid and V7 durations | [Persistence tests](../../src/lib/session/session-persistence.test.ts) cover placement, rotation, marquee, clipboard and views. Frame and layer tests cover active pointers, durations, independent Cels and thumbnails. |
| Unmigratable or unreadable rows | Unknown schemas, missing, short or mismatched Cels, missing committed originals, isolation of malformed closed works, read-only export and retry after broken PNG decode. |

## Verification

All browser tests used isolated synthetic data. The [restart test](../../e2e/editor/storage-restart.test.ts) creates a temporary profile, blocks one manifest append, retries the same pixels and holds completion. A separate [native IndexedDB reader](../../e2e/editor/read-database.ts) checks the PNG bytes and placement, both drawings' pixels, tab order and selection. After closing Chromium, it compares the reconstructed data on disk before starting the editor and again after restoration. The profile is removed afterward.

The baseline replay on `cda739e` failed as expected with the old red source. The sandbox initially blocked wasm-opt. The following runs used the repository WASM build with permission and the shared measurement lock. The first type check found two transaction mode errors. The first focused session run passed 178 of 191. Fixes covered fixture shape, surviving tabs, transaction failures and stale bases. Additional isolation tests initially passed 45 of 53 with six fixture upgrade rejections. Separating the fake databases and detaching restored buffers resolved those failures.

The first full Chromium run passed 207 of 208. Its workspace fault injector still intercepted getAll after the reader moved to get. Initial expanded browser checks passed 6 of 8. They needed a first-write barrier and canvas coordinates at the intended zoom. One later focused run passed 12 of 13 because the copy-name locator also matched frame duration. The locator now uses the recovery dialog. Each rerun starts a new suite with Playwright retries disabled.

After a 211-test Chromium pass, two additional unit assertions exposed a cancelled stroke retaining its last intermediate sample after several exit writes. A conditional version now compares against the latest pinned fallback and distinguishes an undo from a view change. A competing save-name check also failed initially. A second stale save dialog can no longer replace an already confirmed name. All 206 session tests passed after these fixes.

Local studies `58ad583`, `6edceb1`, `26da736`, `f9c8a3c` and `bd7130f` informed retry ownership, close semantics, view-only saves and the comparison flow. This implementation uses its own compacted store. Fault injection and independent reads run in tests only.

The standard Svelte configuration excludes e2e. A supplemental strict TypeScript pass over that directory found one untyped event receiver and three ambiguous Playwright arguments. Declaring the database receiver and passing the target database name explicitly fixed all four. Closed blanks have a separate lifetime check. Closing removes them from the strip and Recovery immediately. The last reader's release allows a subsequent collection to delete their manifests and Cels. A closed nonblank edit remains available for review.

The first commit hook rejected an assignment to a readonly name map in the new collection test. The fixture now initializes the map when constructing the drawing.

### Final checks on the work branch

| Check | Result |
| --- | --- |
| `bun run check` | 0 errors, 0 warnings |
| Strict TypeScript including `e2e/**/*.ts` and Svelte ambient declarations | Passed |
| `bun run test` | 1,847 passed in 102 files, including the last-reader collection test |
| `bun run build` | Static production build passed |
| `bun run test:e2e --workers=4 --retries=0` | 211 Chromium tests passed, including the persistent-profile restart |
| Reference exits, session recovery, concurrent sessions and restart after the test typing edits | 16 Chromium tests passed with retries disabled |
| Markdown lint and Git whitespace checks | Passed |

No skips or automatic test retries were added. The local, ignored `coverage/WEB-015/` directory contains run logs. Use `red.log` for the baseline, `all-browser1.log` for the first full run, `all-browser3.log` and `browser5.log` for final browser results, and `vitest5.log` for the final unit suite.
