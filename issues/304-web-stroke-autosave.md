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

- A stroke that changed the document starts a save as it ends. Pointer samples
  never write.
- Strokes, the debounce timer, and ordinary flushes that arrive during a save
  share one follow-up. On exit, a queued document write can go straight to
  IndexedDB, which serializes the transactions.
- A failed save keeps its changes pending for the next save.
- A cancelled or no-change stroke does not rewrite its document, so the
  modification time and the saved-work order stay as they were.
- The saves at `beforeunload`, `visibilitychange`, and unmount remain.

Out of scope: warning UI, the Apple shell, reference-image tests, and CI.

## Results

| File | Description |
|------|-------------|
| `src/lib/session/auto-save.ts` | Stroke lifecycle, serialized saves with one shared follow-up, `whenIdle()` |
| `src/lib/session/session-storage.ts` | `writeSession()` and `updateDocument()`, each in one transaction |
| `src/lib/session/session-persistence.ts` | Builds the records and delegates the write |
| `src/lib/session/session.ts` | `dispose()` closes storage after requested saves finish |
| `src/lib/canvas/editor-session/dirty-notifier.ts` | `markStrokeInProgress`, `commitStroke`, `discardStroke` |
| `src/lib/canvas/editor-session/document-change-journal.svelte.ts` | Reports the History verdict at stroke end |
| `e2e/editor/stroke-autosave.test.ts` | Early save and reload, no writes while drawing, interrupted shape |

### Key Decisions

- The History comparison at stroke end decides whether a stroke changed the
  document. A cancelled shape restores its pixels and is discarded; a cancelled
  freehand stroke keeps its pixels and is saved.
- Starting the save at stroke end was not enough. A first version read the stored
  records before writing them and still lost 19 of 40 immediate exits. The write
  and its commit are now requested before the save first yields. The `saved` flag
  and creation time come from the last read, are checked against the replaced
  record, and are corrected if another browser tab changed them.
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
- **No automatic retry.** A failed save waits for the next change or flush. It is
  logged to the console, not shown to the user.
- **Cost of a save.** Each save copies the pixels of every open tab, changed or
  not. Copying only changed documents would remove most of the 14 ms above.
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
alive. Instead, `flush('exit')` at beforeunload, hidden visibility, or unmount
submits pending document changes immediately when a follow-up already exists.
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

This narrows the loss window. It cannot guarantee delivery of lifecycle events,
a successful transaction, or completion of cleanup or cross-tab metadata repairs
after teardown. Crashes, forced kills, other browsers and real storage failures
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
