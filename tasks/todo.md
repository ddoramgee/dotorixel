# Todo

## Ordered plan

Adopted 2026-12-26. Work through these steps in order, one at a time. Use [progress](progress.md) for active work and the next step. Keep these IDs when splitting work into issues. The other sections retain independent candidates. Revisit ordering with the user if blockers or data loss change priorities.

Preserve standalone drawing, saving and editing. Existing storage may be redesigned without migrating legacy data. Decide only cross-cutting questions early. Detail each UI and format when its step starts. Neither a new storage format nor an engine has been selected.

### 1. Portable artwork files (Milestone 4)

For 1.1, compare document, workspace and reference data. Document loss risks and two acceptance examples. Leave encoding and implementation to later steps.

- 1.1 — Map what a still and a layered animation must preserve across web and Apple
- 1.2 — Round-trip both examples through a JSON candidate and compare fidelity, size and restore cost before choosing representation and core ownership
- 1.3 — Reject invalid dimensions, opacity, frame references and unsupported versions before applying data
- 1.4 — Export one editable artwork without changing auto-save state on failure or cancellation
- 1.5 — Import as a new artwork, edit and resave without overwriting a namesake
- 1.6 — Verify web and Apple exchange in both directions using the same examples

### 2. Optional projects

- 2.1 — Persist project identities and names while keeping standalone works accessible
- 2.2 — Switch between works and projects in the library and create an empty project by name
- 2.3 — Copy a work into the first asset card and edit the copy independently
- 2.4 — Create an asset by name and canvas size in the existing editor without leaving a card on cancellation
- 2.5 — Reopen two assets across tabs and restarts without divergent edits
- 2.6 — Verify retry and membership consistency after save failure or interruption
- 2.7 — Rename works and assets from tabs and saved-work browsers across both shells and verify project renaming separately
- 2.8 — Delete one asset and recover from failure without affecting other works

First usage check: copy a standalone counter into a village project, draw a shopkeeper, reopen and edit both, and verify the original counter remains unchanged. Use the same card grid starting with the first asset.

### 3. Project exchange

- 3.1 — Collect the project index, editable works and required references and report missing material by asset
- 3.2 — Export a consistent project snapshot with explicit failure handling
- 3.3 — Import into a new project and protect existing data on conflicts, corrupt input or quota failures
- 3.4 — Edit and exchange again in another environment before verifying project deletion and cancellation
- 3.5 — Verify Apple project browsing, editing, exchange and save failure feedback

### 4. Categories and production guides

- 4.1 — Create categories and show counts in top filters including all and uncategorized
- 4.2 — Move assets and verify creation and copying within a filter after reopening
- 4.3 — Rename and remove categories without losing assets
- 4.4 — Choose guide inputs using two real categories and verify authoring, editing and cancellation
- 4.5 — Consult a guide while drawing without mutating existing pixels
- 4.6 — Exchange categories and guides and compare human and tool access to the same rules

### 5. Engine and agent workflow trials

- 5.1 — Batch export approved PNG and sprite sheets with path conflict handling
- 5.2 — Place both assets in one engine and repeat after pixel and timing changes
- 5.3 — Compare web download and desktop folder workflows before choosing engine integrations
- 5.4 — Compare UI automation and CLI lookup of asset IDs, categories and guides
- 5.5 — Import an external PNG as a reviewable draft and stop replacement on conflicts
- 5.6 — Validate agent creation and reclassification and assess MCP based on client needs

## Milestone 4: Animation-Capable Editor

- Feedback link to Google Form
- Apple Pencil: hover preview + palm rejection ([PRD](../issues/251-apple-pencil-hover-palm-rejection.md))
  - [255 — Device verification pass (HITL)](../issues/255-apple-pencil-device-verification.md)
- (review) In-editor feedback widget
- (review) Public roadmap & feature voting system — depends on user base size
- (review) Evaluate serde-wasm-bindgen + tsify for WASM↔TS serialization — revisit when project file format requires multi-type Rust↔JSON↔TS conversion
- Feature guide page (basic usage instructions)

## Future milestones (directional hypotheses — redesign based on user feedback)

- Editor for Game Developers (Milestone 5) — evaluate broader scope after the ordered trials
- Beyond the Editor (Milestone 6)

## Deferred

- Dual Shell PoC — Platform Comparison (native development deferred)
  - Input latency — event-to-pixel-update measurement on both shells
  - Bundle size — Tauri `.app` vs native `.app`
  - Implementation effort — per-feature LOC and time comparison

## Review backlog (not assigned to a milestone)

- Reference image window polish — opacity slider, lock toggle, flip H/V, rotate (deferred from Milestone 3 MVP)
- Reference image import — clipboard paste support (Ctrl/Cmd+V), deferred from Milestone 3 MVP
- Design: share artwork dialog — URL sharing dialog UI (.pen)
- Share artwork via URL
- FG/BG swap UI improvements
- Dark mode toggle UI — design tokens support dark theme (`data-theme="dark"`), no UI to switch yet
- Document error conditions on `PixelCanvas` public API — `new`, `with_color`, `from_pixels`, `restore_pixels` all return `Result` but only document partial constraints; add `Err` variant descriptions per Rust API Guidelines C-FAILURE
- Canvas resize via border drag — drag canvas edges to change canvas dimensions
- Timelapse recording — capture drawing process for playback/export
- Web pen priority — palm rejection + hover target cell, the web counterpart of the 252–254 Apple Pencil work. Pointer Events already report `pointerType: 'pen'` (Apple Pencil / S Pen / Surface pen), and the interaction machine already defers only `'touch'` begins and keeps pen out of the two-touch gesture check — but a pen begin is still blocked while any interaction is active, and a two-touch palm ends an in-flight pen stroke and enters pinching (isomorphic to the pre-252 Apple gap). Port the pen-priority semantics (CONTEXT.md: Originating Touch / Gesture Signal) to `canvas-interaction.svelte.ts`; hover preview arrives via pen hover pointer events (iPadOS 16.4+ Safari, S Pen, Windows stylus) with natural degradation. Whether to also admit mouse-hover target cell on desktop is a separate decision
- TimelinePanel mobile touch targets — the header/row icon buttons (add-layer, add-reference, visibility, remove, reorder, fit-to-canvas) stay 24px on compact/medium, below the ≥44px touch guideline (`web-styling.md`) and the 187 spec §5 ("header actions ≥44px"). Pre-existing controls untouched by 191; enlarge to ≥44px on the mobile Timeline tab and coordinate with the 192 Frames action group.
- Apple tab strip keyboard navigation — ArrowLeft/Right + Home/End roving focus for hardware keyboards (web `TabStrip.svelte` keydown parity); needs `FocusState`/`onKeyPress` plumbing. Deferred from the 264 PR review (cubic P3): not in the 264 acceptance scope, and an independent slice
- Apple Reference placement deactivation cleanup — leaving the Reference Layer during a placement gesture retains its draft; cancel on successful layer deactivation and verify reselect/commit behavior. Pre-existing path identified in PR #387; separate from the behavior-preserving Edit lifecycle refactor.
- Apple drag interruption recovery — OS-interruption residual across every drag surface. SwiftUI `DragGesture` has no cancel callback, so a drag whose `onEnded` never arrives leaves its state applied until the next drag. The in-app orphan paths self-heal (structure mutation mid-drag cancels via `onChange`; collapse cancels via `onDisappear`, since PR #347 review), so what remains is system-level teardown only — app backgrounded mid-drag, gesture preempted by the OS. The web clears the equivalent state on `pointerCancel`; a `scenePhase` reset is the candidate guard. Needs a hands-on read of whether teardown actually skips `onEnded` on device before adopting it (deferred from 260). Three surfaces carry the identical residual, so adopt the guard for all of them at once: the layer sidebar's row handles (`TimelinePanel.layerDrag` — preview offsets stay applied and the body's `scrollDisabled` lock stays on), the frame ruler's headers (`TimelinePanel.frameDrag`, added in 286 — same residual on the horizontal axis, raised by coderabbitai on PR #374), and the Reference placement overlay (280 — its latch stays set and its placement draft applied)
- Apple bindings staleness guard — `build-rust.sh` bootstraps Swift bindings only when `apple/generated` is empty, so a workspace built before a binding-surface change compiles against stale bindings until regenerated manually; add an mtime-based regeneration guard (surfaced by greptile on PR #342; recurred on 285 and 382 as the binding surface keeps growing)
- Apple auto-save failure surfacing — a failed SwiftData save restores the dirty state and retries silently, with no log or user-facing notice; the Apple sibling of [307](../issues/307-web-autosave-quota.md). Surface it (log, then notification) once the shell has a logging convention (noted in 265 review)
- Apple toggleGrid dirty marking — `toggleGrid` marks the *document* dirty for a flag stored in the workspace record's viewports, rewriting the document record and stamping `updatedAt` for an edit that never touched it; the 292 onion-skin toggle marks the workspace instead (the PR #351 reasoning). Align `toggleGrid`
- Flaky e2e: Reference Window reload persistence — `e2e/editor/reference-images.test.ts` "window position survives a page reload" failed once, then passed on solo and full re-runs (2026-07-04, surfaced during 205 verification). Timing-sensitive chain: drag via raw pointer events → reload → IndexedDB workspace restore. Investigate/stabilize if it recurs
- Web shared-state document rewrite — verify remaining paths such as selection clipboard changes before assuming document writes. Tool and color changes already mark the workspace. The initial untouched-tab flow passes without manual dirty notifications (see [300](../issues/300-web-initial-session-tab-persistence.md)).
- (review) SessionPersistence missing-record hardening — consider writing missing records regardless of the dirty set if another caller can omit a new Document; not a reproduced defect in the current initial-session flow (see [300](../issues/300-web-initial-session-tab-persistence.md)).
- Web hydration opacity validation (coordinate with 1.3) — the Apple binding rejects non-finite / out-of-`[0,1]` layer opacity at its `from_layers` boundary (PR #349 review); the web's `WasmDocumentBuilder.add_layer` still accepts any f32, an isomorphic gap (a persisted NaN slips past the compositor's clamp and renders the layer transparent). Port the same guard, or promote the opacity invariant into a core validating constructor (ReferencePlacement precedent), when the persistence surface next changes
- Core/wasm `from_drag` span hardening — `MarqueeRegion::from_drag`'s `max − min + 1` is `i32` arithmetic, safe today because core and wasm callers pass shell-internal canvas coordinates (the Apple FFI validates spans at its own boundary since PR #353). If either path ever accepts unbounded external coordinates (file import, scripting), add a checked wide-arithmetic constructor in core and route all three boundaries through it (deferred from the #353 review)

## Future triggers

- First external contributor → set up CLA
- Community forming → add CONTRIBUTING.md, Code of Conduct, issue/PR templates
- Menu bar, command palette, or plugin system needed → adopt Action pattern for unified command dispatch (see [`docs/research/action-pattern-research.ko.md`](../docs/research/action-pattern-research.ko.md))
