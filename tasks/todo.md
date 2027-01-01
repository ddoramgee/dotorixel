# Todo

## Ordered plan

Web owns this sequence. See [Web progress](progress-web.md), [Apple plan](todo-apple.md) and [coordination rules](progress.md). Keep original plan IDs when splitting issues. Take the first ready step in order. Record deferred checks with their blocker and revisit when ready. Keep independent ideas below the plan until selected.

Preserve standalone drawing, saving and editing. Existing storage may be redesigned without migrating legacy data. Decide only cross-cutting questions early. Detail each UI and format when its step starts. The [single-Document exchange decision](../docs/decisions/single-document-exchange.en.md) covers portable files. Local storage strategy, project packaging and engine selection remain separate decisions.

### 1. Portable artwork files (Milestone 4)

- 1.3 — Reject invalid dimensions, opacity, frame references and unsupported versions before applying data. Follow the [SHARED-002](../issues/SHARED-002-document-exchange.md) validation boundary
  - [SHARED-003 — Validation draft awaiting policy review, implementation pending](../issues/SHARED-003-document-validation.md). Review [WEB-006 measurements](../docs/research/web-005-007.md#web-006), [WEB-007 rendering results](../docs/research/web-005-007.md#web-007), [WEB-009 partial composition](../issues/WEB-009-partial-composite.md), [WEB-010 editor study](../issues/WEB-010-editor-composite.md) and [WEB-011 stroke study](../issues/WEB-011-stroke-fidelity.md) before choosing resource limits.
    - [Evaluate B2 first with B1 as the control](../docs/notes/document-validation-draft.en.md#before-adopting-b2). Review header and JSON integrity, canonical Cel mapping, independent edits, compatibility and failure isolation before adoption.
  - [Canvas memory and size limits](#canvas-memory-and-size-limits) — use the measurements to inform resource policy.
- 1.4 — Export one editable artwork without changing auto-save state on failure or cancellation
- 1.5 — Import as a new artwork, edit and resave without overwriting a namesake
- 1.6 — After 1.5 and A10, verify web and Apple exchange in both directions using the same examples

### 2. Optional projects

- 2.1 — Persist project identities and names while keeping standalone works accessible
- 2.2 — Switch between works and projects in the library and create an empty project by name
- 2.3 — Copy a work into the first asset card and edit the copy independently
- 2.4 — Create an asset by name and canvas size in the existing editor without leaving a card on cancellation
- 2.5 — Reopen two assets across tabs and restarts without divergent edits
- 2.6 — Verify retry and membership consistency after save failure or interruption
- 2.7 — Rename works and assets from web tabs and saved-work browsers (Apple counterpart A13) and verify project renaming separately
- 2.8 — Delete one asset and recover from failure without affecting other works

First usage check: copy a standalone counter into a village project, draw a shopkeeper, reopen and edit both, and verify the original counter remains unchanged. Use the same card grid starting with the first asset.

### 3. Project exchange

- 3.1 — Collect the project index, editable works and required references and report missing material by asset
- 3.2 — Export a consistent project snapshot with explicit failure handling
- 3.3 — Import into a new project and protect existing data on conflicts, corrupt input or quota failures
- 3.4 — Edit and exchange again in another environment before verifying project deletion and cancellation
- 3.5 — After 3.4 and A14, verify Apple project browsing, editing, exchange and save failure feedback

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

## Canvas memory and size limits

Web 1.3 · [SHARED-003](../issues/SHARED-003-document-validation.md). [WEB-013 findings and open decisions](../docs/research/web-013.md) are ready for review. Supporting larger canvases is a follow-up development goal with no target size or schedule yet. Keep 256 px per axis in the current product and [separate reader limits from format versioning](../docs/notes/document-validation-draft.en.md#canvas-dimensions-and-reader-support). Coordinate shared Rust changes with Apple before implementation.

- [x] [Compare cel copy-on-write with full snapshots](../docs/research/web-013.md#editing) at 256×256 and 320×180. The studies covered 4 layers × 24 frames, 130 strokes and 100 undo/redo steps, single-cel and whole-document edits, duplicate isolation, branching, failed saves and pixel equality after reopening.
- [ ] Review cel sharing and [immutable reference sharing](../docs/research/web-013.md#history-and-saves) for adoption. Verify native memory and ownership separately.
- [ ] Define limits for each axis and separate [encoded file, inflated buffer, logical grid and peak memory budgets](../docs/notes/document-validation-draft.en.md#proposed-limits-for-review). Before expansion, review measurements to decide whether to cap canvas area separately. Check arithmetic before allocation and enforce bounds while streaming. Distinguish warnings from rejected operations and preserve existing artwork when exchange limits are exceeded.
- [ ] Choose whether to add a byte budget alongside the 100-step limit after reviewing the [64 and 128 MiB experiments](../docs/research/web-013.md#history-and-saves). Count shared allocations once, check undo and redo, and decide how to handle [one oversized edit](../docs/research/web-013.md#policy-review) and aggregate memory pressure.
- [ ] Profile remaining WASM-to-JS copies for timeline occupancy and autosave with [WEB-015 per-Cel persistence](../docs/notes/web-storage.en.md). Measure dirty drawing snapshots, catalog scans, long-lived writer pins and recovery list memory before raising limits. Include first-time gallery writes and large clipboard changes separately from routine saves. Optimize only remaining bottlenecks and verify atomic recovery after a failed save.
- [ ] Profile composition separately. If it limits interaction, compare partial redraw with full composition, including old and new bounds, cancellation and undo.
- [ ] Before raising the product limit, complete the [expansion checks](../docs/notes/document-validation-draft.en.md#before-expanding-canvas-support). Verify mixed-size session recovery across versions. Preserve unsupported tabs and their order while editing supported ones. Apply both dimensions in one undoable resize without saving intermediate sizes. Check fit and pointer alignment in narrow landscape and portrait views.

Deferred ideas: revisit region-based undo and trimming transparent cell margins if individual cells still dominate memory. Consider user-visible linked cells only when artists need edits to propagate across frames.

## Milestone 4: Animation-Capable Editor

Apple Pencil and other native work are tracked in the [Apple plan](todo-apple.md).

- Feedback link to Google Form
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
- Flaky e2e: Reference Window reload persistence — `e2e/editor/reference-images.test.ts` "window position survives a page reload" failed once, then passed on solo and full re-runs (2026-07-04, surfaced during 205 verification). Timing-sensitive chain: drag via raw pointer events → reload → IndexedDB workspace restore. Investigate/stabilize if it recurs
- Web shared-state document rewrite — verify remaining paths such as selection clipboard changes before assuming document writes. Tool and color changes already mark the workspace. The initial untouched-tab flow passes without manual dirty notifications (see [300](../issues/300-web-initial-session-tab-persistence.md)).
- (review) SessionPersistence missing-record hardening — consider writing missing records regardless of the dirty set if another caller can omit a new Document; not a reproduced defect in the current initial-session flow (see [300](../issues/300-web-initial-session-tab-persistence.md)).
- Web hydration opacity validation (coordinate with 1.3) — the Apple binding rejects non-finite / out-of-`[0,1]` layer opacity at its `from_layers` boundary (PR #349 review); the web's `WasmDocumentBuilder.add_layer` still accepts any f32, an isomorphic gap (a persisted NaN slips past the compositor's clamp and renders the layer transparent). Port the same guard, or promote the opacity invariant into a core validating constructor (ReferencePlacement precedent), when the persistence surface next changes
- Core/wasm `from_drag` span hardening — `MarqueeRegion::from_drag`'s `max − min + 1` is `i32` arithmetic, safe today because core and wasm callers pass shell-internal canvas coordinates (the Apple FFI validates spans at its own boundary since PR #353). If either path ever accepts unbounded external coordinates (file import, scripting), add a checked wide-arithmetic constructor in core and route all three boundaries through it (deferred from the #353 review)

## Future triggers

- First external contributor → set up CLA
- Community forming → add CONTRIBUTING.md, Code of Conduct, issue/PR templates
- Menu bar, command palette, or plugin system needed → adopt Action pattern for unified command dispatch (see [`docs/research/action-pattern-research.ko.md`](../docs/research/action-pattern-research.ko.md))
