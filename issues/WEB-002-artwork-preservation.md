---
title: Map single-artwork preservation requirements
status: done
created: 2026-12-27
track: web
---

## Web 1.1 investigation

Compare Web and Apple session data at `dc48831` and identify loss risks for a single editable artwork. Define two acceptance examples without choosing a format or running a conversion.

## Preservation map

These requirements apply to opening one editable drawing on either platform. Keep existing same-device session recovery, including Marquee restoration, unchanged.

| Scope | Observed in local storage | Single-artwork requirement and loss risk |
| --- | --- | --- |
| Document | Both store the tab name and canvas dimensions. Apple keeps the name outside DocumentSnapshot. | Carry the name, width and height. Cropping to visible pixels loses transparent margins and shifts coordinates. |
| Pixel Layers | Both keep ordered IDs, names, visibility and opacity. | Preserve every layer independently, including hidden layers. Flattening discards covered pixels and prevents further edits. |
| Frames and Cels | Both keep ordered frame IDs, durations in ms and per-layer pixels keyed by frame ID. Apple also stores current-frame pixels per layer. | Preserve RGBA for every layer × frame pair, even a fully transparent Cel. Reading just the current buffer loses movement. Linking by ordinal can swap poses after reorder. |
| Edit target | Both store active layer and frame IDs and the next layer number. | Keep both pointers and the counter. Starting at the first frame can redirect a stroke. Counting surviving layers can reuse numbers after deletion. |
| Selection | Both capture a rectangular Marquee and preserve pre-commit pixels during a floating move. | Carry the pre-commit pixels only. Exclude the preview and Marquee. Open with no selection so an old boundary cannot silently clip new strokes. |
| Workspace | Both store tab order, active tab, viewport, grid, onion skin, tools and colors. Timeline collapse lives on the document record. Web also stores center guides and the selection clipboard. | Keep recipient settings. Exclude these fields, panel layout, playback state, playhead and undo history. A preview frame must never replace the edit target. |
| Local storage | Both manage document ID, saved flag and creation/update times. | Import as a fresh local item even with an identical name. Reusing local metadata risks overwriting or misordering existing works. Keep internal layer and frame identities distinct from local storage identity. |
| Reference Layer | Web persists a source Blob. Apple encodes source RGBA as PNG. One underlay spans all frames below the Pixel Layers. | Include the source image itself, natural dimensions, ID, name, visibility, opacity, position, uniform scale and rotation. Compare decoded pixels without access to the original path. Exclude the underlay from rendered artwork exports. |
| Separate references | Web stores per-document gallery images and window states in the workspace. Closed saved tabs can lose these references. Apple has no corresponding gallery. | Exclude gallery images and reference window layout. When gallery material exists, warn at export that both are omitted so users know the file does not back them up. |

## Acceptance examples

Use 8×8 canvases with (0, 0) at top left, x right and y down. Use opaque RGB primaries and their full-intensity combinations for named colors. All unlisted pixels are transparent black. Compare raw Cels independently of the export composite. These are expected outcomes for later checks.

### Still — 씨앗

One 100 ms frame. Set the next layer number to 7. Select a 1×1 Marquee at (2, 3) on the active bottom layer.

| Bottom to top | Raw RGBA at (2, 3) | Visible | Opacity |
| --- | --- | --- | --- |
| 바탕 | (255, 0, 0, 255) | Yes | 100% |
| 점 | (0, 0, 255, 255) | No | 50% |

1. Open beside the same-named original. Expect both raw buffers intact, all margins transparent, 바탕 and the sole frame active, counter 7, no selection and unchanged recipient grid and tool. On a separate copy, paint at (3, 3) without deselecting. The mark must appear.
2. Compare (2, 3) using [core source-over rounding](../crates/core/src/color.rs). Initially expect (255, 0, 0, 255). Show 점 for (128, 0, 128, 255), then hide 바탕 for (0, 0, 255, 128).
3. Show and select 바탕 again. Erase only its red pixel in the import, save and reopen. Expect an empty 바탕 and intact blue in 점. The original still opens with red and hidden blue. Add a layer to the import and expect number 7 followed by counter 8.

### Animation — 깜박임

Create A, B, C in that order. Keep [A's initial UUID](../crates/core/src/frame.rs) equal to `00000000-0000-0000-0000-000000000000`, with distinct nonzero IDs for B and C. Reorder to B → A → C. Both Pixel Layers are visible at 100%. Activate 빛 on A.

| Playback order | Duration | 몸 (lower) | 빛 (upper) |
| --- | --- | --- | --- |
| B | 80 ms | Red (1, 4) | White (1, 3) |
| A | 160 ms | Red (2, 4) | All transparent |
| C | 240 ms | Red (3, 4) | Yellow (3, 3) |

Place a visible 3×2 Reference Layer named 밑그림 below both layers. Set cyan at source (0, 0) and magenta at (2, 1), position (1, 2), scale 2 and opacity 50%. Use an input with [one clockwise quarter-turn](../crates/core/src/reference_placement.rs) already stored. Rotating the whole drawing leaves the reference unchanged. Open one unrelated image in a Web gallery window.

1. Open without the source image available. Compare the decoded 3×2 source, placement and orientation on all three frames. Expect no reference pixels in rendered output. Verify gallery image and window layout are absent from the file and check the exclusion notice at Web 1.4.
2. Compare all six Cels by layer and frame ID, including empty A/빛. Expect B → A → C, 80 + 160 + 240 = 480 ms per cycle, A/빛 active and no selection.
3. Without changing layer or frame, add one white pixel at (2, 3). Save and reopen. Compare all six Cels again. Only A/빛 changes. Expect the same IDs, order, durations, active target and underlay.

## Evidence and limits

- Web [tab capture](../src/lib/canvas/editor-session/tab-state.svelte.ts) and [session persistence](../src/lib/session/session-persistence.ts) separate source images, Cels and workspace references. See [platform coverage](../docs/platform-status.md) for gallery limits.
- Apple [document](../apple/Dotorixel/State/DocumentSnapshot.swift), [workspace](../apple/Dotorixel/State/WorkspaceSnapshot.swift) and [session persistence](../apple/Dotorixel/Persistence/SessionPersistence.swift) show the split. Local recovery can reduce a damaged frame axis to one frame or omit an unreadable reference. Count either as preservation failure even if opening succeeds.
- [WEB-001](WEB-001-restore-frame-identity.md) was merged in `dc48831`. The [Web loader](../src/lib/canvas/wasm-backend.ts) seeds the [builder](../wasm/src/lib.rs) with B's stored ID, avoiding a duplicate nil UUID when A follows. Keep this regression case. Session recovery alone does not verify portable files.
- [Domain definitions](../CONTEXT.md) distinguish edit pointers, transient previews and output. [Document operations](../crates/core/src/document.rs) advance the layer counter independently of layer count.

## Results

| File | Description |
| --- | --- |
| `issues/WEB-002-artwork-preservation.md` | Web 1.1 storage comparison, loss risks and two reproducible acceptance examples for both platforms. |

### Notes

Static review only. Representation and core ownership remain open for 1.2. Neither example has been exchanged as a file. Bidirectional verification belongs to 1.6 after Web 1.5 and Apple A10.
