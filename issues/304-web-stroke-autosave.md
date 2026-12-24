---
title: Web stroke auto-save — store a finished stroke without the debounce
status: done
created: 2026-12-23
---

## Problem Statement

A stroke reached IndexedDB only after a 3-second debounce. Refreshing or closing
the browser tab before that relied on the save at unload, which often did not
finish. [007](007-session-persistence.md) scenario 5 expects that stroke to survive.
Against a production build of `e0031ad`, an immediate exit lost it in 45 of 60 attempts.

## Solution

- Finishing a changed stroke requests a save immediately. During a save,
  further requests share one follow-up that snapshots the latest changes.
  Pointer samples restart the debounce. A pause or flush can save a live stroke.
- Undo and other ordinary edits keep the three-second debounce. On the first
  exit signal, pending edits including live strokes go to IndexedDB even during a save.
  Repeated signals without new edits do not rewrite those documents.
- The workspace and selected bodies commit together. Each closed document
  gets a separate cleanup transaction checking the latest workspace and
  saved state. Explicit saves atomically store the body and a separate
  record for `saved` and `createdAt`. Auto-save leaves this record intact.
- A failed save keeps its changes pending for the next save.
- Discarding an unchanged stroke by itself leaves the timestamp alone.
  If a save already captured intermediate pixels, restoring the originals
  requires a rewrite that refreshes `updatedAt` and can reorder Saved Works.

Out of scope: warning UI, the Apple shell, reference-image tests, and CI.

## Results

| File | Description |
|------|-------------|
| `src/lib/session/auto-save.ts` | Stroke lifecycle, shared follow-up, ordered exit writes, `whenIdle()` |
| `src/lib/session/session-storage.ts` | Atomic workspace and body writes, separate cleanup, explicit save metadata |
| `src/lib/session/session-persistence.ts` | Builds the records and delegates the write |
| `src/lib/session/session.ts` | `dispose()` closes storage after requested saves finish |
| `src/lib/canvas/editor-session/dirty-notifier.ts` | `markStrokeInProgress`, `commitStroke`, `discardStroke` |
| `src/lib/canvas/editor-session/document-change-journal.svelte.ts` | Reports the History verdict at stroke end |
| `e2e/editor/stroke-autosave.test.ts` | Early save, rapid samples, interrupted shape, undo on exit |

### Key Decisions

- The History comparison at stroke end decides whether a stroke changed the
  document. A cancelled shape restores its pixels and is discarded; a cancelled
  freehand stroke keeps its pixels and is saved.
- Starting the save at stroke end was not enough. A first version read the stored
  records before writing them and still lost 19 of 40 immediate exits. The write
  and its commit are now requested before the save first yields.
  A separate retention record now replaces the original post-commit
  correction for concurrent saves.
- The original exit flush waited for a running save. The follow-up below
  changes how the browser receives that write.

### Validation (2026-12-23)

Baseline `e3a46f2`, result `cd3389a`. Local Chromium against `vite build` output,
isolated contexts, no retries. Screen and database agreed in every attempt.

| Latest stroke lost | Before | After |
|---|---|---|
| Immediate exit, 1 worker | 16/20 | 0/20 |
| Immediate exit, 8 workers | 30/40 | 0/40 |
| Exit after a confirmed save, both worker counts | 0/60 | 0/60 |
| Supplementary: exit without the on-screen check | 32/40 | 0/40 |
| Supplementary: one stroke on 64, 128, 256 px works | 16/60 | 0/60 |
| Supplementary: three clicks back to back on a new work | 11/20 | 1/20 |

Twenty rapid strokes, three runs each. Times are median / 95th percentile in ms.

| Work | Document writes before → after | Pointer-up handler before → after |
|---|---|---|
| 16 px, 1 tab | 1 → 13 (7 strokes changed nothing) | 0.2 / 0.8 → 0.7 / 1.0 |
| 256 px, 1 tab | 1 → 20 | 0.1 / 0.4 → 0.5 / 0.8 |
| 256 px, 8 tabs | 1 → 20 | 0.1 / 0.3 → 1.0 / 2.4 |
| 256 px, 8 tabs, 3 layers × 8 frames | 1 → 20 | 0.4 / 1.1 → 14.2 / 23.3 |

Vitest 1757 passed, E2E 161 passed, `bun run check` 0 errors.

### Notes

- **Original residual loss.** When a stroke ends while the previous save is still running
  and the page goes away at once, that stroke can be lost (1/20 above, 5/20 in an
  earlier pilot of the same logic).
- **Other edits still debounce.** Undo, clear, transforms, and layer or frame
  changes wait 3 seconds or for the exit flush.
- **Original retry behavior.** A failed save waited for the next change or flush. It is
  logged to the console, not shown to the user.
- **Original cost of a save.** Each save copied the pixels of every open tab.
  The selective snapshot follow-up below measures the cost of skipping clean tabs.
- One run with 8 tabs had a cluster of slow frames, up to 283 ms. Four more runs
  per build stayed at or below 50 ms; the cause was not established.
- The WASM build is blocked by an unaccepted Xcode license on this Mac. Both builds
  used the same existing `wasm/pkg`; the Rust sources are identical.
- Not covered: other browsers, mobile, crashes, power loss, and storage-full errors
  from a real browser.

## Follow-up — immediate exit during a burst (2026-12-23)

On `5e56a6f`, three clicks followed immediately by reload sometimes restored
only the first one or two pixels. The first write had already requested commit,
but the next write depended on its completion callback. Unload joined that
same promise. Delaying only the readwrite completion notification by 250 ms
reproduced the loss on both reload and close.

Submitting every stroke separately would give up batching during ordinary
drawing. Waiting longer at unload would still depend on the page staying
alive. At this stage, `flush('exit')` at beforeunload, hidden visibility, or unmount
submitted pending document changes immediately when a follow-up already existed.
The single-signal fix below removes that prerequisite.
The readwrite transactions cover the same stores, so IndexedDB runs them in
creation order even though the JavaScript promises can overlap. The existing
save path takes the latest snapshot and consumes dirty IDs. Repeated exit
signals without new edits do not rewrite the document or advance its timestamp.
If the page stays alive, the queued follow-up waits for these writes and picks
up failures and further edits before flush and disposal finish.

### Repeated comparison

Production builds using the same existing WASM package, Chromium, eight workers,
isolated contexts, no retries. Each trial clicked distinct pixels on a new
16×16 work, then reloaded or closed with beforeunload and reopened in the same
context. Immediate trials made no check between the last click and exit.
Controls waited for the expected pixel count in IndexedDB. After restoration,
canvas and active document agreed at every target pixel in all 360 trials.

| Lost latest stroke | Reload before → after | Close before → after |
|---|---|---|
| Three clicks, immediate | 2/20 → 0/20 | 0/20 → 0/20 |
| One click, immediate | 0/20 → 0/20 | 0/20 → 0/20 |
| Three clicks, confirmed | 0/20 → 0/20 | 0/20 → 0/20 |
| One click, confirmed | 0/20 → 0/20 | 0/20 → 0/20 |
| Three clicks, delayed callback, immediate | 10/10 → 0/10 | 10/10 → 0/10 |

That build still depended on callbacks for cleanup and cross-tab metadata
repairs. The later concurrent save fix removes the repair step. Lifecycle
event delivery and transaction success remain outside application control. Crashes, forced kills, other browsers and real storage failures
remain untested.

### Input and exit cost

Twenty strokes per run, three runs per build, alternating build order. Times
are median / p95 in ms. Neither build wrote during pointer moves.

| Work | Document writes per run, both builds | Pointer up before → after |
|---|---|---|
| 16 px, 1 tab | 13 (7 unchanged) | 0.6 / 1.1 → 0.7 / 1.4 |
| 256 px, 8 tabs, 3 layers × 8 frames | 20 | 13.8 / 15.9 → 13.8 / 15.0 |

Separately, suppressing write completion callbacks and dispatching a synthetic
beforeunload after each of 20 further changes measured the synchronous cost
when a write is pending. The handler issued one document put per event instead
of zero. Handler time rose from 0.0 / 0.1 ms to 0.2 / 0.3 ms on the small work
and from 0.0 / 0.1 ms to 12.8 / 15.1 ms on the large work. This measures
submission only. The existing full-workspace snapshot cost still applies.

### Regression checks

With write completion callbacks suppressed, the new reload test restored
one of three pixels on the baseline and all three in eight consecutive runs
on the fix. Full Chromium E2E 162 passed, Vitest 1761 passed, and
`bun run check` reported zero errors and warnings.

## Follow-up — skip unchanged document pixels (2026-12-23)

The dirty set already limited writes. Before that check, `Workspace.toSnapshot()`
had called every tab's `toSnapshot()`, reading every Cel through WASM and
copying its pixels again in the tab snapshot. Even a settings change paid
this cost.

Auto-save now supplies `Workspace.toSaveSource()`. It captures shared settings,
references and display states and exposes every tab's ID, viewport and snapshot
function. `SessionPersistence` invokes that function only for the open documents
selected for writing. This uses the existing union of pending document IDs and
live strokes, including inactive tabs. It reads the selected pixels and submits
the transaction synchronously. No document cache needs invalidation after a
failure or cancellation. Full snapshots, saveAll, restoration, the IndexedDB
schema and exit ordering are unchanged.

### Exit regression comparison

Compared with `09c8a0c` under the preceding production-build protocol using
the same WASM binary and Chromium, eight workers and no retries. Canvas and
active IndexedDB document agreed on every target pixel across all 360 trials.
Each cell gives losses per build for the baseline and the change respectively.

| Latest stroke lost | Reload | Close and reopen |
|---|---|---|
| One click, immediate | 0/20 → 0/20 | 0/20 → 0/20 |
| Three clicks, immediate | 0/20 → 0/20 | 0/20 → 0/20 |
| One click, confirmed | 0/20 → 0/20 | 0/20 → 0/20 |
| Three clicks, confirmed | 0/20 → 0/20 | 0/20 → 0/20 |
| Three clicks, delayed callback (250 ms), immediate | 0/10 → 0/10 | 0/10 → 0/10 |

### Copy counts and latency

Three runs of 20 strokes per build, alternating build order. Times in ms use
the same median / p95 calculation as the earlier measurements. A separate
20-stroke run per build counted Cel reads at the WASM boundary via
`Uint8Array.slice` stacks during pointer up, outside the timing runs.

| Work | Tabs / Cels read per document write | Document / workspace puts per run | Pointer up before → after |
|---|---|---|---|
| 16 px, 1 tab | 1 / 1 → 1 / 1 | 13 / 14 in both | 0.6 / 1.4 → 0.6 / 1.4 |
| 256 px, 8 tabs, 3 layers × 8 frames | 8 / 192 → 1 / 24 | 20 / 20 in both | 16.2 / 18.5 → 5.7 / 9.5 |

Seven strokes on the small canvas changed nothing. Neither build wrote during
pointer moves. In the large case, 20 strokes read 3,840 → 480 Cels. Counting
the binding copy, tab snapshot and serialization together gave 8,160 → 1,440
typed-array slices. All layers and frames of the changed document are still
copied. These counts exclude browser-internal copies.

The synthetic exit test suppressed completion callbacks and dispatched
beforeunload after each of 20 further changes. Each event still submitted one
document put. Synchronous handler time was 0.2 / 0.3 → 0.2 / 0.3 ms for the
small work and 13.45 / 15.0 → 5.2 / 6.4 ms for the large work.

### Timing limits

The faster synchronous path did not consistently shorten the wait for
IndexedDB's completion event. For the large work that interval from pointer
up was 16.7 / 19.8 → 14.9 / 34.9 ms. The first changed-build run also had
a 132.8 ms frame gap. Two additional large runs per build kept frame gaps
at or below 33.5 ms and measured 13.9 / 14.5 → 4.8 / 6.1 ms in the pointer-up
handler, but completion still took 14.8 / 16.5 → 15.0 / 33.6 ms.

Across all five large runs, the first stroke took 15.1–21.8 → 33.6–35.2 ms
to report completion. The message posted from the first animation callback
showed a similar delay. For strokes 2–20 combined, completion was
15.4 / 18.5 → 14.9 / 16.5 ms. See the investigation below for the first-stroke
timing. This local Chromium sample measures event delivery and cannot establish disk durability or performance on other devices.

### Selective save regression checks

A settings-only flush read a Cel on the baseline and none on the fix. Tests
also cover an untouched tab beside a stroke, a pending frame edit alongside
a live stroke followed by cancellation, and retrying a failed pixel read
with fresh document data. Vitest 1764 passed, Chromium E2E 162 passed, and
`bun run check` reported zero errors and warnings.

## Follow-up — first stroke timing (2026-12-23)

**Decision.** Keep selective saving and the existing submission order. The
longer wait for the completion listener is real under continuous automated
input. The trace shows the next stroke running ahead of that listener.
The earlier benchmark measured a MessageChannel task posted from a
requestAnimationFrame callback, so its “frame” time also included waiting
for the main thread. Neither measurement identifies when ink became visible.

### Reproduction

Reused copies of both production builds and verified their sources against
`09c8a0c` and `3651b4f`, with identical WASM and local Playwright Chromium
1208. Repeated the original 20 strokes per size in A/B/B/A order in isolated
contexts. Times in ms from pointer-up dispatch. First shows both runs,
later shows the median of the remaining strokes. The 16 px work had 13
writes per run, so later completion covers 24 changes per build.

| Work and signal | First before | First after | Later before → after |
|---|---|---|---|
| 16 px, handler | 2.4, 1.5 | 1.5, 1.5 | 0.65 → 0.60 |
| 16 px, completion event | 32.4, 31.7 | 31.9, 33.4 | 13.5 → 13.7 |
| 256 px, handler | 14.8, 15.9 | 5.8, 6.1 | 14.2 → 5.1 |
| 256 px, completion event | 16.0, 17.1 | 34.9, 35.1 | 15.0 → 14.8 |

### Where the extra time went

A separate Chromium trace on the original large fixture (8 tabs, 3 layers,
8 frames) aligned the input events, IndexedDB backend and page callbacks
against the first pointer up. Times in ms, rounded.

| Event | Before | After |
|---|---|---|
| Returned from IDBTransaction.commit | 16.1 | 7.2 |
| Backend TransactionCompleteCallbacks | 16.2 | 7.6 |
| Pointer-up listener finished | 16.3 | 7.3 |
| First requestAnimationFrame callback | 16.9 | 13.4 |
| Next pointer-down dispatch | 31.4 | 14.2 |
| MessageChannel task | 17.8 | 33.8 |
| Transaction complete listener | 17.8 | 33.9 |

The faster handler let Playwright send the next move and press one frame
earlier. The second mouse-down task occupied the main thread from 14.1 to
33.1 ms. Both callbacks ran immediately afterwards. In the baseline trace
they had already run before the next press. The backend event establishes
transaction progress, without implying durable disk sync.

### Timing controls

- Two untraced runs on the optimized large fixture submitted the first write
  at 5.6 and 5.9 ms. Animation callbacks ran at 13.7 and 13.9 ms, the next
  press at 14.3 and 14.6 ms, and completion listeners at 33.7 and 34.4 ms.
  On subsequent strokes the callbacks usually beat the next press.
- Leaving 90 ms between synthetic strokes gave first completion at 13.2 and
  14.5 ms. Moving the mouse immediately but leaving 45 ms before pressing
  gave 14.9 ms. Shifting the release by 8 ms after the last move changed
  its phase from about 3 to 14 ms after the previous frame timestamp.
  The write was submitted at 5.7 ms and the event arrived at 7.0 ms.
  Only the input driver changed.
- A separate trace drawing on the top layer reproduced the queue order.
  Backend completion was at 7.65 ms and page notification at 35.4 ms.
  With tracing, even a later stroke sometimes showed the same delay.
  This rules out a fixed first-save initialization cost as the explanation.
- Removing the animation loop, MessageChannel, canvas instrumentation and
  trace still gave 34.7 and 34.6 ms on the optimized build versus 16.1
  and 15.0 ms before. The measurement hooks alone cannot explain the delay.

### Visible ink

The original large fixture paints underneath two opaque layers. Its stored
pixel check cannot establish visible feedback. A companion experiment selected
the top layer and inspected PNG frames from Chromium's Page.startScreencast.
For each stroke, the first frame with a new dark pixel in the starting band
was timed against the pointer-down event timestamp. The band was clear before
input. Medians below cover three fresh contexts per size and build, each
drawing four separated lines. One run per configuration omitted the IDB,
canvas and animation instrumentation.

| Input to first ink in a captured frame | First before → after | Later before → after |
|---|---|---|
| 16 px, 1 tab | 22.5 → 18.3 ms | 20.0 → 20.0 ms |
| 256 px, 8 tabs | 48.5 → 49.6 ms | 21.8 → 22.8 ms |

On the large work, the first frame with at least 30 dark pixels across the
end band arrived a median 2.1 → 2.0 ms after the first release. The initial
press itself was slower on both builds. In the top-layer traces its dispatch
took 26.8 → 28.0 ms, versus 18.2 → 18.2 ms for the second press, before any
save of the corresponding stroke. The exact source of that shared startup
cost remains open. There is no evidence here of an extra frame of ink latency
from selective saving. Capture can add overhead or omit frames and does not
measure physical screen presentation.

The previous 132.8 ms interval did not recur. The longest animation timestamp
gap was 33.6 ms in the eight original-protocol runs and 34.3 ms in the
additional probes with animation monitoring. The earlier outlier remains
unexplained. Only the investigation record changed.

## Follow-up — concurrent browser tabs

Two independent connections reproduced both races on `5244031`. The browser
tests in `e2e/editor/concurrent-session.test.ts` use two pages in one Chromium
context. They let IndexedDB commit and withhold the JavaScript completion
notification for the single-tab workspace write to control the order.

1. A had read an unsaved work. B saved it explicitly. A drew a new pixel
   and closed before it could correct the stale `saved: false` in its copy.
   The work disappeared from Saved Works. The test reopens the card and
   checks the new pixel. The storage test also checks both timestamps,
   the thumbnail, session restore and later cleanup.
2. A replaced a two-tab workspace with one tab. B then wrote both tabs
   and edited the removed work. Releasing A's completion notification let
   its cleanup delete the work B had just written. The resulting workspace
   referenced a missing document and failed restoration. The test reloads
   B and checks both tabs, the selected tab and its pixel. A separate check
   closes the work again with no intervening writer and verifies deletion.

### Storage changes

An explicit document write now stores `saved` and `createdAt` under the
array key `[documentId]` in the workspace store, atomically with the document.
This key cannot collide with the string key `current`. Auto-save still submits
the selected document bodies, workspace and commit before yielding. It never
overwrites this separate record. Content, including the name, and workspace
still follow last-writer-wins. Explicit deletion removes both records.

Reads, saved-work listing and cleanup use this metadata in the same transaction
as the body. Existing V7 bodies without separate metadata keep their inline
fields. A writer that saw a separate record tags its body so a missing record
after deletion does not revive that save. No database upgrade or bulk rewrite
is needed. Raw inline fields can be stale. Older clients that only read them
cannot provide these guarantees when versions are mixed.

Cleanup still runs after workspace replacement. Each candidate now gets a
read-write transaction across both stores. It checks the latest tab order
and saved state and deletes only a readable, closed, unsaved work. Teardown
can interrupt cleanup and leave unused data. This does not coordinate live
editors or merge edits across tabs.

### Concurrent save regression checks

Production builds of `5244031` and the fix used the same WASM binary and
Playwright Chromium. Both two-page tests failed on the baseline (zero saved
cards and one restored tab respectively). Each passed five times on the fix.
The listener must be installed before the application registers its handler.
The second test checks that the first editor is still waiting before release.

In each build, both the restored canvas and IndexedDB
showed all expected pixels in 180/180 isolated exit attempts, with no retries.

| Exit condition | Reload losses per build | Tab close losses per build |
|---|---|---|
| One click, immediate | 0/20 | 0/20 |
| Three clicks, immediate | 0/20 | 0/20 |
| One click, after confirmation in IndexedDB | 0/20 | 0/20 |
| Three clicks, after confirmation in IndexedDB | 0/20 | 0/20 |
| Three clicks, immediate, completion listeners delayed 250 ms | 0/10 | 0/10 |

Three runs of 20 strokes per fixture and build, alternating build order.
Times are median / p95 in ms before → after. Completion measures notification
from IndexedDB after pointer up. Seven small strokes repeated existing pixels.
Neither build wrote during pointer moves.

| Work | Document / workspace puts per run in both | Pointer up | Completion |
|---|---|---|---|
| 16 px, 1 tab | 13 / 14 | 0.6 / 1.4 → 0.6 / 1.3 | 13.7 / 31.6 → 13.9 / 31.3 |
| 256 px, 8 tabs, 3 layers × 8 frames | 20 / 20 | 5.0 / 6.9 → 4.9 / 6.1 | 14.9 / 34.5 → 14.9 / 33.4 |

With completion notifications held, 20 synthetic beforeunload events per
fixture and build still submitted one document each. Synchronous submission
cost was 0.2 / 0.4 → 0.2 / 0.3 ms for small works and 4.65 / 5.8 → 5.1 / 6.0 ms
for large works. Explicit saves incur one additional metadata put outside
these stroke measurements. These local samples do not establish a speedup,
durable writes after forced termination or behavior in other browsers.

## Follow-up — one exit signal after undo

On `22ac395`, an undo during a stroke save started the debounce without
queuing a follow-up. The first exit signal cleared the timer and requested
a follow-up that still needed the first save's completion callback. A second
signal could then submit the undo. The first signal now submits pending
document edits before checking for a queued follow-up. The follow-up still
drains exit writes and retries failures if the page survives. Workspace-only
changes during a save can still wait for that follow-up.

Production builds used the same WASM binary and Chromium. Each isolated trial
held the JavaScript completion notification for the first stroke, verified
one painted pixel in IndexedDB, then clicked Undo. The single-signal test
dispatched one synthetic beforeunload and opened another page to inspect
restoration while the first remained open. The other cases used real reload
or Playwright close with beforeunload and reopen in the same context.

| Undo lost on both canvas and in IndexedDB | `22ac395` | Fix |
|---|---|---|
| Single simulated signal | 10/10 | 0/10 |
| Reload | 0/10 | 0/10 |
| Close and reopen | 0/10 | 0/10 |

All real exits delivered both beforeunload and hidden visibility. Document
put counts after those events were 1 then 2 before the fix and 2 then 2
afterwards, including the original stroke. These trials establish a gap
with one signal. They did not reproduce user-visible loss on normal Chromium
reload or close and do not cover forced termination.

## Follow-up — unfinished strokes and deleted V7 works

On `4994f08`, a stroke in progress was tracked separately from completed
edits. While the first write awaited completion, even two exit signals
skipped the second stroke. Exit now considers both sets and uses the dirty
flag to avoid resubmitting the same pixels. A new sample marks the state
dirty again. Unit tests cover new samples, cancellation restoring the
original pixels and a failed exit write retried while the page stays open.

The two production builds used the same WASM binary and Chromium. Each
trial withheld the completion notification after the first pixel committed,
pressed a second pixel and kept the pointer down. Controlled trials dispatched
beforeunload and opened a second page to inspect restoration. Actual reload
delivered beforeunload and hidden visibility. The restored canvas and active
IndexedDB document agreed on every trial.

| Second pixel lost | `4994f08` | Fix |
|---|---|---|
| One simulated signal | 10/10 | 0/10 |
| Two simulated signals | 10/10 | 0/10 |
| Actual reload | 10/10 | 0/10 |

After the fix, the first signal raised the document put count from one to
two and the second left it at two. These checks require a lifecycle signal.

With two isolated IndexedDB connections, A read a saved V7 document with
only inline metadata. B deleted it. Editing in A then brought it back into
Saved Works. Now `getDocument` uses a read-write transaction to establish
missing retention metadata for an inline-only save before remembering it.
The first read adds one metadata record, preserving the original body and
creation time. A concurrent delete removes that record too. The stale edit
reopens as unsaved with its new pixels. There is no schema upgrade or bulk
migration. The first metadata write requires writable storage.
