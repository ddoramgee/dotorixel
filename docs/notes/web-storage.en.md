# Web drawing storage

[WEB-015](../../issues/WEB-015-reference-exit.md) · 2027-01-02 · Web only

## Rollout

The web editor now uses IndexedDB `dotorixel-studio`, version 2. On first launch without a preview database it starts exactly like a new installation, with an empty My Works library and a fresh workspace. It never opens, reads, migrates, upgrades or deletes the previous `dotorixel` database. Existing drawings in that database will be absent from this editor. Both databases may still count toward the same origin quota.

The 256 px per-axis ceiling, Apple storage, history limits and [single-document exchange decision](../decisions/single-document-exchange.en.md) stay unchanged. A standalone drawing needs no project. Storage keys and revision tokens are private to this browser.

## Commit and recovery

[The store](../../src/lib/session/version-store.ts) uses a stable drawing ID, a unique lifetime for each creation and a token for each content version. Wall clocks only supply display dates. A write enqueues all requests and calls commit before yielding. Transaction completion acknowledges the write. Any failed request or synchronous submission error aborts the batch.

| Store | Responsibility |
| --- | --- |
| versions, documents | Ordered small receipts identify the observed base and pending predecessors. Immutable manifests point to the frame and layer grid. |
| cels | Immutable RGBA bytes keyed by lifetime and Cel key. Validate the slot, part lengths and checksum when loading new records. Reuse unchanged keys. |
| originals, imports | Original Reference Layer blobs and separate commit receipts. Placement lives with the drawing. |
| workspace, actions | Shared editor state, per-tab views and version-specific selections. Open and close actions refer to a particular opening so a stale strip cannot silently undo another close. |
| keep, retired | Explicitly saved name and creation time, and deletion markers scoped to a lifetime. Recheck the observed version before destructive actions. |
| decisions, pins | Deferred reviews, copy destinations and the versions that active editors may still use. |

An exit cannot rely on another callback. While a reference import is pending, a new stroke can commit a manifest with both its current source and an eligible replacement descriptor. The import transaction creates its own receipt, original and independent workspace witness together. The [reader](../../src/lib/session/drawing-records.ts) uses the replacement only if that receipt exists. After an abort it uses the previous source. A missing receipt with a surviving witness or original also fails restoration, as does a committed receipt with missing required bytes. Readable pixels remain available for export. A failed save stays pending until a successful retry of that work or an explicit discard.

The first successor of an observed head advances the drawing. A competing successor or late edit after deletion stays separate. Further edits on that branch advance the branch. The editor shows [Recovery](../../src/lib/ui-editor/ReviewWorks.svelte) at startup or after a local save and checks again when browsing My Works. Compare versions, export visible pixels, defer the decision or save and open a named copy. The copy transaction rechecks the two versions and records the destination lifetime and original version token atomically. An interrupted decision can reuse only that exact head. A changed, deleted or untracked destination requires a fresh copy. The editor reads back and hydrates the destination before confirming the decision in a second transaction. A failed copy leaves the source available. There is no automatic pixel merge or live synchronization between windows.

## Storage and resource bounds

Restore reads small receipts plus the open drawings in one transaction. Browsing saved works composites the active frame of retained drawings without reading their originals. Recovery checks unverified heads individually, including closed saved drawings, then loads exceptional versions and their peers. The test inspector can read an entire synthetic database independently. Product code never bulk-loads all drawing bodies, Cels or originals.

A second transaction folds tab actions and retains heads, unresolved branches and pinned bases. It removes superseded manifests and unreferenced bytes by lifetime. A failed collection can be retried after a later save. Web Locks protect suspended writers and allow a subsequent open to reclaim abandoned pins. Writers without Web Locks mark their pins as untracked. A clean close releases them. An abnormal exit can leave them indefinitely, including gallery bytes. A missing or unreliable lock query keeps the pins because a suspended tab can still resume. Long-lived editors can also retain bases until disposal. Repeated edits do not require an unbounded snapshot history.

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

### Initial checks at `d09f93e`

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

## Release review

Compared with `d09f93e` using disposable data. Failures below were observed in the named tests or probes unless identified as code inspection. The integration base for the whole branch is `origin/main` at `cda739e`.

| Check | Before | Evidence after the change |
| --- | --- | --- |
| [Reference-only work](../../e2e/editor/storage-restart.test.ts) | Removing the last Pixel Layer left a valid drawing that stopped restoration at the first restart. | Native IndexedDB reads matched the PNG, active layer, tab order and painted sibling before and after opening the editor on two successive Chromium launches. Adding a Pixel Layer and painting persisted in both tabs. |
| [Close and late edits](../../e2e/editor/close-tabs.test.ts) | A layer added to the target while completion was held disappeared on reopen. Two layers survived out of three. | Finish the target interaction and repeat the save if its edit generation advances. The reopened drawing has three layers. Existing delayed sibling, retry, discard and two-window cases remain covered. |
| [Empty openings](../../src/lib/session/session-storage.test.ts) | Inspection found different close and collection predicates. The first duration, canvas dimensions and layer counter could be overlooked. | Both paths require an automatic, transparent, single-frame 16 × 16 opening with default timing, layer settings and counter. Timing-only, resized and counter changes survive collection. A true blank becomes collectible only after its last reader releases it. |
| [Import evidence](../../src/lib/session/drawing-records.ts) | Removing the receipt alone or together with its original selected the fallback silently. Missing originals alone already failed. | All three faults reject full restore and retain readable pixels. Check the lifetime, layer, choice key and resolved structure. A surviving witness distinguishes a lost pair from a real abort. The existing abort and no-callback cases still pass. |
| [Damage and retries](../../e2e/editor/session-recovery.test.ts) | A broken reference could keep all open drawings in read-only recovery indefinitely. Inspection found that an unreadable peer could also hide a valid version. | Keep read-only export and offer “Open readable drawings”. Editing the sibling, retrying and reopening preserved both the edit and the broken source bytes. A failed saved item remains listed in Recovery. A healthy competing version remains copyable beside a missing Cel. |
| [Copy and cleanup](../../src/lib/session/session-storage.ts) | Inspection found collection at startup and a copy decision that preceded hydration. | No deletion at open. Denied source verification creates no decision. Interrupted destination verification preserves the source across collection and retry reuses one destination. Collection checks retained versions before deleting superseded data and rolls back on uncertainty. An active reader holds its base across peer edits. |
| [Upgrade handoff](../../src/lib/session/version-store.ts) | Inspection found two different preview layouts at version 1 and no connection handoff. | Chromium showed a blocked upgrade, then rejected an incomplete preview with its version and sample intact. A real version change saved a debounced layer, released the connection and paused editing. A simulated close warned of unsaved work and retained PNG export. A newer layout or unknown required feature stops opening. |
| [Document and image bounds](../../src/lib/reference-images/image-bounds.ts) | Invalid writes accepted 65,535 ms, an infinite dimension, duplicate IDs, an exhausted counter or short pixels. The binding silently shortened unsupported timing. | Require whole milliseconds from 1 through 60,000 before applying the setter. Reject malformed records and detect same-length substitutions in checksummed Cels. Check image headers before decode and compare the oriented dimensions and exact RGBA length on restore, including equal-area transposition. |
| [Exit contention](../../e2e/editor/stroke-autosave.test.ts) | The collector and a Recovery read queued behind it could delay the next edit until the page disappeared. | A save interrupts its collector. Acknowledgement follows commit and the Recovery refresh follows maintenance. The editor test compared all bytes after a second stroke or undo during held collection. Both passed three consecutive runs each and the full suite. |

### Exit measurements

A local Chromium probe submitted two rapid writes through `SessionStorage`, closed the page without awaiting the last write, closed the browser process and reopened the persistent synthetic profile. Random RGBA Cels began with bytes (0, 0). The first edit wrote (101, 0). The second wrote (101, 202) or undid the first. The probe read those bytes back through the storage reader. The separate editor restart tests use a native IndexedDB inspector. Each probe row is a single observation per build. These numbers cannot establish failure rates or a browser threshold.

| Schedule | Initial bytes after restart | Revised bytes after restart |
| --- | --- | --- |
| 16², collection held for up to 250 ms | (101, 0) | (101, 202) |
| 16², held, undo | (101, 0) | (0, 0) |
| 16², unchanged gallery and clipboard | (0, 0) | (101, 202) |
| 127², 64,516 bytes | (101, 202) | (101, 202) |
| 129², 66,564 bytes | (0, 0) | (101, 202) |
| 256², 262,144 bytes | (101, 0) | (101, 202) |
| 256², held, unchanged media, undo | (101, 0) | (0, 0) |

Initially each media case resubmitted 1,049,600 bytes of gallery Blobs and 262,144 clipboard bytes per edit. Revised submissions sent zero unchanged media bytes. Gallery order is stored separately to avoid reordering survivors on removal and addition. A changed 256² Cel still sends 262,144 pixel bytes in five 49,152-byte parts and one 16,384-byte part. The limit applies per value. Tests verify the backing buffer sizes, all assembled bytes and rejection of a missing middle part. Submitted payload counts exclude metadata and browser overhead. In held runs the log shows collection starting between submissions and its abort event after the second submission.

### Rollout and limits

- No preview release was evident in the fetched main history or remote branches containing `d09f93e`. Actual preview exposure is unknown. The complete eleven-store preview can advance to version 2. Earlier incompatible layouts require a compatible editor. Old preview tabs may need to close manually. V7 belongs to the separate, untouched database.
- New writes record a layout, required features and writer identifier. Older unmarked records may lack checksums or a witness. Losing all independent evidence of a pending import can still resemble an abort. Checksums detect accidental substitutions and provide no authenticity guarantee.
- The provisional reference budget is 10 MiB compressed, at most 8,192 pixels per axis and 16,777,216 pixels overall (64 MiB for one RGBA surface). This bounds individual surfaces. Decoder scratch space, animation, multiple images, first imports and changed clipboards can still cost more. The drawing limit stays at 256 px per axis.
- Chromium coverage does not establish behavior in other engines, during process kills before commit, power loss, eviction, OS suspension or back-forward cache transitions. Unknown data may delay reclamation. Large-library cost, aggregate memory and unconfirmed writes remain rollout considerations.

### Final release checks

A bundled copy of the `d09f93e` storage code created a real version 1 database in a disposable Chromium context. The new reader upgraded it to version 2, saved and reopened it. All 262,144 Cel bytes, the gallery Blob and the four clipboard bytes matched. An initial probe could not import ignored files through the development server. Loading the local bundle in the synthetic page kept the server's access policy intact.

| Sequential check | Result |
| --- | --- |
| `bun run check` | 0 errors and 0 warnings |
| Supplemental strict TypeScript over all E2E files | Passed |
| `bun run test` | 1,868 passed in 102 files |
| `bun run build` | Static production site built |
| `bun run test:e2e --workers=4 --retries=0` | 219 Chromium tests passed |
| Preview upgrade and exit probes | Preview data matched and all seven final exit observations matched the intended edits |

Earlier runs exposed a late completion gate in the concurrent close test, a stroke coordinate calculated from the checkerboard instead of the artwork, and a gallery ordering tie after deletion. The tests now install the gate before close and compute the actual pixel position. The interrupted-collection test still compares the entire stored buffer. No test exclusions or automatic retries were added.

Local logs under ignored `coverage/release/` include `ref-red.log`, `close-red.log`, `proof-red.log`, `invalid-red.log`, `parts-red.log`, `collector3.log`, `exit-red.log`, `exit-last.log`, `preview2.log`, `check2.log`, `types2-e2e.log`, `vitest2.log`, `build2.log` and `chromium2.log`.

## PR 412 review

The starting revision was `c7c2c26`. The [review log](../metrics/ai-reviewer-accuracy.md#log) identifies individual findings. The following observations use synthetic drawings and isolated browser contexts.

| Scenario | Initial observation | Regression check |
| --- | --- | --- |
| [Late first stroke](../../src/lib/session/session-storage.test.ts) | After window A closed a blank, folded the close and released its pin, window B painted. The old token removed the newer head from Recovery during collection. | Require a token match before removing the head. Release B, reopen and collect again. The original blank is gone and the full edited Cel remains available as an unlisted drawing. |
| [Undo and import](../../e2e/editor/reference-exit.test.ts) | The saved stroke was undone before the debounce. A held import committed a blue PNG and zero painted pixels. Redo was visible before immediate close. Reopening showed the PNG with zero painted pixels. | Compare the exit with the submitted draft as well as the acknowledged base. Check the complete original stroke buffer and exact PNG bytes after reopening. |
| [Interrupted copy](../../src/lib/session/session-storage.test.ts) | Interrupting confirmation, then editing the destination, returned the edited drawing. Deleting it blocked all retries. | Verify original, competing and edited first-pixel values of 11, 22 and 33. Check the pending source during verification, then reopen and collect. The fresh copy contains 22 and the earlier edit or deletion stands. An unchanged destination still reuses one copy. |
| [Damaged Cel](../../src/lib/session/cel-storage.ts) | A null part key raised an IndexedDB DataError during isolated restore. | Validate every key first. Normal restore fails, explicit isolation opens the sibling, and the damaged manifest survives another save and reopen. |
| [Selection control](../../e2e/editor/concurrent-session.test.ts) | Appending only a selection action made the editor open the first tab while the inspector still reported the second. | Replay opening IDs and selection independently. Both readers agree on the first tab. Drawing contents and order stay equal. |
| [Gallery and pins](../../src/lib/session/version-store.ts) | Explicit reopening rewrote the gallery and masked missing rows after a peer save. A later lock-aware window also collected a live lockless base. | Check gallery IDs and Blob bytes before explicit reopen. Retain workspace rows while pinned and release an untracked base only after explicit close. |
| [Comparison](../../e2e/editor/reference-exit.test.ts) | Back disconnected the old canvas and switching rendered red then blue correctly. A late rejected decode still hid the new copy button. | Ignore results after destruction. Confirm the new work stays usable, and toggle the reference with a stable accessible name and pressed state. |

Chromium delivered the transaction completion to the database listener in the capture phase. The test now checks the event target and phase, pending publication, active Pixel Layer and a black pixel during the real pointer drag before closing. Both painted pixels survive restart. A separate two-window test checks the offset stroke while the restored Independent copy is still selected. The inspector also rejects a same-length Cel change, a mismatched receipt or witness, and a foreign import lifetime.

### Review verification

Sequential checks passed with zero Svelte errors or warnings, strict TypeScript over all E2E files, a static production build, 1,881 Vitest cases in 102 files and 226 Chromium cases with four workers and zero retries. Five timing, copy, comparison and selection tests passed twice more with two workers. No skips were added. Local logs and the review inventory are under the ignored `coverage/WEB-015/pr412/` directory. See `sequence.log`, `repeat.log` and `review.md`.

These tests cover clean close, transaction interruption and reopening with synthetic data. An untracked writer that crashes can still pin old bytes. Older unchecksummed Cels and interruptions before commit retain the rollout limits above.
