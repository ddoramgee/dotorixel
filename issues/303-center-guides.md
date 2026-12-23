---
title: Center guides and shared display settings
status: needs-triage
created: 2026-12-23
---

# Center guides and shared display settings

## Problem

Artists need a consistent center when aligning sprites across frames. Counting
grid cells is awkward on mixed even and odd dimensions. Alternating light and
dark dashes looked too much like a selection boundary in user feedback.

## Approved design

See [the Pencil canvas](../docs/pencil-dotorixel.pen), FEATURE SPECS →
Center Guides — Display Settings (node `mDddq`, design commit `f305734`).
Follow [the canvas guide](../docs/agents/pencil-canvas.md) for Pencil access.

- Each tab controls visibility separately from the pixel grid. Offer both axes,
  vertical only and horizontal only. Retain the chosen axes across off/on.
- Share style and color across tabs. Default to a solid line in `#008FA6`.
  Also offer stationary single-color dashes (5 px on, 5 px off). Exclude the
  alternating contrast pattern. Keep width at 1 screen pixel and opacity at 80%.
- Preview color changes immediately. Support a color picker and six-digit hex
  input. Restore defaults resets style and color without changing visibility,
  axes, grid or drawing colors. Invalid input must preserve the last valid color.

## Proposed acceptance checks

- Use canvas coordinates. On 16 × 15 the vertical guide divides columns 8 and 9
  and the horizontal guide bisects row 8 (one-based). Check 15 × 16, 15 × 15
  and 16 × 16 too. Recompute after resize. Verify pan, zoom, a hidden pixel grid
  and frame changes. Clip to artwork bounds and keep line weight constant.
- On bright and dark artwork, drag a selection across the guides. Keep the
  moving selection border visible above stationary guides. Drawing and sampling
  on a guide must use the underlying artwork. Check exported pixels with guides
  on and off for equality. Exclude guides from thumbnails and frame composites.
- With two tabs, choose different axes, toggle one off and change style and color.
  Verify independence and shared values, then restore defaults. Test workspace
  restoration and older sessions missing the new fields.
- Verify that guide-only edits leave undo history, unsaved prompts, modification
  times and saved-work ordering unchanged. A simultaneous brush edit still saves
  the affected work. Check keyboard and touch access and localized labels.

## Desktop refinement (2026-12-23)

The user selected B in the desktop comparison (Pencil node `jSqXm`).
Keep the grid toggle and place a split button beside it. One click on the
guide icon toggles the active tab's guides. Its pressed state follows visibility.
The arrow opens guide settings without toggling the guides. Replace the general
display settings trigger on desktop and omit the grid switch in this popover.
Keep the guide switch, axes and shared appearance controls. Escape closes the
popover and returns focus to the arrow without discarding the selection.
The mobile comparison (`K1Vm12`) is pending review.

## Decisions before implementation

- 2026-12-23: The user chose web first to validate the controls on desktop
  and mobile web before considering native Apple work. Choose entry points
  for both layouts. Native Apple changes are outside this phase.
- Proposed initial state is off, with both axes on first use. The mockup shows
  guides and a selection together for comparison. Decide playback visibility,
  saved-work reopen behavior and whether a shortcut is needed. Shift+G is a
  candidate only.
- Exclude snapping, arbitrary movable guides, mirrored strokes, animated guides,
  configurable thickness and configurable opacity. No changes to grid persistence
  or unrelated save behavior.
