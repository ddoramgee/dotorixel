---
title: Center guides and shared display settings
status: done
created: 2026-12-23
---

# Center guides and shared display settings

## Problem

Artists need a consistent center when aligning sprites across frames. Counting
grid cells is awkward on mixed even and odd dimensions. Alternating light and
dark dashes looked too much like a selection boundary in user feedback.

## Approved design

See [the Pencil canvas](../docs/pencil-dotorixel.pen), FEATURE SPECS →
Desktop Center Guides (option B, `jSqXm`) and Mobile Center Guides
(`K1Vm12`, gestures approved, layout under review). The initial display
settings mockup (`mDddq`) is archived in LEGACY.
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

## Mobile interaction (2026-12-23)

Use the center guide button next to the grid in Draw and Layers (Pencil
`K1Vm12`). Tap to toggle once. Press and hold to open the same sheet as
Settings → Guide settings without leaving the canvas. Retain that visible
settings route for discovery and access without a timed gesture.

Verify with guides initially on and off. A long press opens the sheet once
and releasing the button must preserve visibility and axes. Cancel a pending
press on pointer cancellation or drag away. Verify the next tap still works.

## Web scope and behavior (2026-12-23)

- Desktop and mobile web first. Native Apple changes are outside this phase.
- Start hidden with both axes for new tabs and reopened saved works. Restore
  visibility and axes on session resume. Keep enabled guides during playback.
  Shift+G toggles visibility in the active tab.
- Exclude snapping, arbitrary movable guides, mirrored strokes, animated guides,
  configurable thickness and configurable opacity. No changes to grid persistence
  or unrelated save behavior.

## Results

| File | Description |
| --- | --- |
| `src/lib/canvas/center-guides.ts`, `renderer.ts` | Draw one or both axes over the artwork, independently of the grid. |
| `src/lib/ui-editor/TopBar.svelte`, `AppBar.svelte` | Desktop split button and mobile tap or hold, with a Settings route for touch. |
| `src/lib/ui-editor/guide-settings-keys.ts` | Protect artwork while operating the desktop popover or mobile sheet. |
| `src/lib/session/session-persistence.ts` | Restore per-tab axes and visibility and shared appearance from the workspace. |
| `e2e/editor/center-guides.test.ts`, `guide-settings-keyboard.test.ts` | Check gestures, rendering, saving, export and keyboard interaction. |

### Key Decisions

Separate the visibility toggle from settings so artists can check alignment
without interrupting drawing. The open arrow uses the pressed background.
Guide changes alone preserve modification times and document history.

### Notes

Local verification on 2026-12-23 passed 1,733 unit and component tests,
158 Chromium E2E tests and type checking. The keyboard regression suite
went from 14 failures to all 23 passing. Physical devices with external
keyboards and screen readers remain unverified. A small screen can obscure
the horizontal guide behind the sheet on first open. Native Apple is out of scope.
