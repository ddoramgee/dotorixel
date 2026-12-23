---
title: Web unsaved inactive-frame protection on tab close
status: done
created: 2026-12-21
---

## Problem Statement

An isolated test reproduction showed a risk of losing unsaved animation work. With
another tab open, the reproduction drew on the first frame of a new, unsaved
document and added an empty second frame (which becomes active, per
[192](192-frame-operations-ui.md)). It then closed the work tab. The save dialog
from [043](043-save-dialog-tab-close.md) did not appear and the tab closed, so
the first frame's drawing was at risk of being discarded.

## Cause

The close handler in `src/routes/editor/+page.svelte` skips the dialog when
`TabState.isDocumentBlank()` returns true. That method read each layer through the
WASM `layer_pixels_at`, which the Rust core (`Document::layer_pixels_at`) limits to
the **active frame's** cel. With an empty frame active, a drawing on another frame
was invisible to the check, so the document was treated as blank.

## Solution

`TabState.isDocumentBlank()` now checks every Pixel Layer's cel on every frame,
hidden layers included, through the existing `frames_metadata` and
`cel_pixels_at` bindings. Reference Layers have no cels and are skipped as before.
Blankness still uses `isBlankCanvas` (every byte zero), so the 043 detection rule is
unchanged. No Rust, binding, or close-handler changes.

## Testing Decisions

- Write failing regression tests first, then apply the minimal fix.
- Unit tests (`tab-state.svelte.test.ts`) cover: all frames empty (blank), drawing
  only on a non-active frame, drawing on a hidden layer, and a hidden layer with a
  drawing only on a non-active frame.
- E2E (`e2e/editor/workspace.test.ts`) follows the user flow in an isolated browser
  context: draw on frame 1, add an empty frame 2 and keep it active, open another
  tab, then close the work tab. Assert that the dialog appears and Cancel keeps the
  tab and its frame 1 drawing. Then save from the dialog, reopen from Saved Works,
  and confirm the frame 1 drawing is preserved.
- Existing behavior stays covered: blank tabs close without a dialog, saved
  documents close without prompting (the `isSaved` branch runs first), and hidden
  layer content still counts as non-blank.

## Out of Scope

Apple behavior, modified-time policy, the shared-state document rewrite, and
performance on very large documents. The check runs only for unsaved documents
and returns at the first non-blank cel. Every cel is copied only in the worst
case: an unsaved document that is blank or whose content is on the last cel
checked.

## Results

| File | Description |
|------|-------------|
| `src/lib/canvas/editor-session/tab-state.svelte.ts` | `isDocumentBlank` scans every frame's cels on every Pixel Layer, hidden included |
| `src/lib/canvas/editor-session/tab-state.svelte.test.ts` | Four `isDocumentBlank` cases: all-empty, inactive frame, hidden layer, hidden + inactive |
| `e2e/editor/workspace.test.ts` | Close-with-empty-active-frame regression covering dialog, Cancel, Save, and reopen |

Changes proposed in [PR #392](https://github.com/ddoramgee/dotorixel/pull/392):
[`7b52224`](https://github.com/ddoramgee/dotorixel/commit/7b522249fe60c9c7566bd9b74fb3512ea3edd579)
(fix and tests) and
[`42a294f`](https://github.com/ddoramgee/dotorixel/commit/42a294fe8b2a09ef3371c76232dcb15c652501bb)
(review follow-up: poll until the drawn pixel differs from blank before capturing
it).

### Key Decisions

- Fix the shell check, not the core accessor: `layer_pixels_at` is deliberately
  active-frame scoped for tools and rendering, and `cel_pixels_at` already provides
  frame-agnostic reads.
- Do not reuse the timeline frame projection's occupancy. It checks alpha only,
  while 043's blank rule checks every byte, so reusing it would change behavior.
- The E2E fits the art to the view before reading pixels. A reopened tab's viewport
  can crop the art and shift the center-pixel helper.

### Relationship to Other Issues

- [043 — Save dialog on tab close](043-save-dialog-tab-close.md): this restores
  043's promise for multi-frame documents.
- [192 — Frame operations UI](192-frame-operations-ui.md): adding a frame inserts
  an empty frame and makes it active, which exposed the active-frame-only check.
- [292 — Apple animation persistence](292-apple-animation-persistence.md): Apple's
  `isDocumentBlank` already scans every cel (inactive frames and hidden layers),
  with its own test. This brings the web shell to parity. Apple code was not
  changed.

### Validation (2026-12-21)

- Red before the fix: the two inactive-frame unit cases failed (`isDocumentBlank`
  returned `true`). The E2E failed because no dialog appeared and the tab closed.
  This was rechecked with the final test against the original production file.
- Local after the fix: 1638 unit tests passed, `svelte-check` reported 0 errors,
  and the full local Playwright suite passed (111). `/verify` on the dev server
  confirmed the dialog, Cancel, Save, and reopen flow.
- CI E2E run #336 on `7b52224`: 111 passed.
- CI E2E run #337 on `42a294f`: 109 passed on the first attempt. Two
  page-refresh tests (`frames.test.ts` refresh survival and `pixel-perfect.test.ts`
  reload persistence) passed on retry; the cause of their first-attempt failures
  was not investigated. The new regression test passed on its first
  attempt.

### Notes

- The local WASM build was blocked by the host's Xcode license prompt, so
  `cargo test` was not run. Rust was not changed. Local tests used a `wasm/pkg`
  copied from a checkout with identical Rust sources. CI built WASM normally.
- Local E2E used `vite dev`, not a production build.
