# Apple development plan

[Apple progress](progress-apple.md) · [Track rules](progress.md) · [Web and shared work](todo.md) · [Platform matrix](../docs/platform-status.md)

Own the native editing experience on iPadOS and macOS. Web parity and native improvements are independent reasons to choose a task. Plan IDs are stable references, not issue numbers. Start with A01 by default. Then prefer the next ready item in plan order, adjusting for user priorities, data loss, available hardware or an upcoming exchange check. Skip unavailable hardware and record blocked dependencies. Keep one active item. Resume a paused item when ready. Never require web parity before a native task.

## Editing reliability and feature parity

- A01 — Verify grid toggling preserves saved work order and modification time. Use two saved works, restart, check grid persistence and confirm a real edit still changes order. Fix only if reproduced.
  - Apple toggleGrid dirty marking — `toggleGrid` marks the *document* dirty for a flag stored in the workspace record's viewports, rewriting the document record and stamping `updatedAt` for an edit that never touched it; the 292 onion-skin toggle marks the workspace instead (the PR #351 reasoning). Align `toggleGrid` with workspace-only persistence.
- A02 — Center guides. Match web 303 for per-tab axes and visibility, shared appearance and export exclusion. Verify touch and keyboard access.
- A03 — Apple auto-save failure surfacing — a failed SwiftData save restores the dirty state and retries silently, with no log or user-facing notice; the Apple sibling of [307](../issues/307-web-autosave-quota.md). Surface it (log, then notification) once the shell has a logging convention (noted in 265 review). Verify failure, retry and recovery without losing edits.
- A04 — Apple Reference placement deactivation cleanup — leaving the Reference Layer during a placement gesture retains its draft; cancel on successful layer deactivation and verify reselect/commit behavior. Pre-existing path identified in PR #387; separate from the behavior-preserving Edit lifecycle refactor.
- A05 — Apple tab strip keyboard navigation — ArrowLeft/Right + Home/End roving focus for hardware keyboards (web `TabStrip.svelte` keydown parity); needs `FocusState`/`onKeyPress` plumbing. Deferred from the 264 PR review (cubic P3): not in the 264 acceptance scope, and an independent slice

## Native input and tooling

- A06 — Apple Pencil: hover preview + palm rejection ([PRD](../issues/251-apple-pencil-hover-palm-rejection.md))
  - [255 — Device verification pass (HITL)](../issues/255-apple-pencil-device-verification.md) — requires a person and compatible iPad. Record device, Pencil, OS, palm, hover and pinch/pan outcomes. Keep unavailable cases pending.
- A07 — Apple drag interruption recovery — OS-interruption residual across every drag surface. SwiftUI `DragGesture` has no cancel callback, so a drag whose `onEnded` never arrives leaves its state applied until the next drag. The in-app orphan paths self-heal (structure mutation mid-drag cancels via `onChange`; collapse cancels via `onDisappear`, since PR #347 review), so what remains is system-level teardown only — app backgrounded mid-drag, gesture preempted by the OS. The web clears the equivalent state on `pointerCancel`; a `scenePhase` reset is the candidate guard. Needs a hands-on read of whether teardown actually skips `onEnded` on device before adopting it (deferred from 260). Three surfaces carry the identical residual, so adopt the guard for all of them at once: the layer sidebar's row handles (`TimelinePanel.layerDrag` — preview offsets stay applied and the body's `scrollDisabled` lock stays on), the frame ruler's headers (`TimelinePanel.frameDrag`, added in 286 — same residual on the horizontal axis, raised by coderabbitai on PR #374), and the Reference placement overlay (280 — its latch stays set and its placement draft applied)
- A08 — Apple bindings staleness guard — `build-rust.sh` bootstraps Swift bindings only when `apple/generated` is empty, so a workspace built before a binding-surface change compiles against stale bindings until regenerated manually; add an mtime-based regeneration guard (surfaced by greptile on PR #342; recurred on 285 and 382 as the binding surface keeps growing). Check a clean and an existing build before binding changes.

## Editable files and projects

- A09 — After Web 1.2 publishes stable examples and validation rules are agreed, export a native artwork and compare layers, frames, timing and references with the examples.
- A10 — After A09 and the 1.3 validation contract, import a copy, edit and reopen. Reject invalid input without changing existing work. Supply Apple fixtures and results to Web 1.6.
  - [APPLE-003 reader](../issues/APPLE-003-b2-reader.md), [APPLE-004 disk evidence](../issues/APPLE-004-reference-persistence.md) and [APPLE-005 save protection](../issues/APPLE-005-reference-encoding.md). Original PNG preservation and publication checks remain open.
- A11 — After A10 and the 2.1 ownership rules, create and reopen an empty native project. Keep standalone drawing accessible.
- A12 — After A11 and agreed copy and recovery behavior from 2.3–2.6, copy, create and reopen assets. Verify independence and interrupted saves.
- A13 — After A12, rename from tabs and the library, verify identity after reopen, and test deletion failure separately. Check that a renamed project remains reachable. Coordinate with 2.7 and 2.8.
- A14 — After A13 and the 3.1–3.3 package contract, export and import a native project, test missing resources and storage failure, then provide evidence for Web 3.5.

## Follow-up decisions

- A15 — After 1.1, compare the native reference underlay with the web reference gallery and floating windows. Identify the smallest missing editing behavior before scheduling UI work.
- A16 — After A14 and the 4.6 guide examples, verify native category and guide round-trip, including preservation of data the current UI cannot edit.

## Acceptance

Use Swift tests for state changes and appropriate simulator or hardware checks for interaction. Check macOS regressions when shared SwiftUI changes. Record what ran, what needs a device and what remains unverified. Update only supported claims in the platform matrix. Confirm actual hardware results before closing 255.
