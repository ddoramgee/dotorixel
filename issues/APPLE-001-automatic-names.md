---
title: Localize automatic artwork and layer names at display time
status: done
created: 2026-12-27
track: apple
---

## Problem Statement

Fresh titles and first layers start in English while added layers retain the creation language. Existing records lack provenance.

## Acceptance

- Render automatic titles, pixel names and unnamed references in English, Korean and Japanese on tabs, the timeline, save dialog, browser and accessibility surfaces.
- Preserve assigned numbers through reorder, deletion, undo, redo and session restore. Skip conflicting names without reclassifying old records.
- Keep filenames, typed titles (even a retyped default) and all legacy names verbatim. Preserve untouched defaults across explicit saves.
- Native session only. WEB-003 is independent. No portable format or shared binding changes.

## Results

| File | Description |
| --- | --- |
| `apple/Dotorixel/State/AutomaticName.swift` | Resolve catalog strings at display time and check exact candidate collisions across all three languages. |
| `apple/Dotorixel/State/` | Assign title numbers across open tabs and pixel numbers from the core counter. Track automatic layers by stable ID through undo and redo. |
| `apple/Dotorixel/Persistence/` | Store optional title and pixel numbers and a reference flag. Missing metadata preserves literal names. Only live layers are saved. |
| `apple/Dotorixel/Views/` | Use the view locale on tabs, the timeline, saved work cards and accessibility labels. A text field write makes a title literal even if it matches the suggestion. |
| `apple/DotorixelTests/` | Cover language changes, collisions, mixed legacy names, history, repeated SwiftData restores, reference replacement and explicit saves. |

### Verification

- macOS arm64, Xcode 27.2. `xcodebuild test -scheme Dotorixel -destination 'platform=macOS'` passed 783 tests in 139 suites with five iOS snapshot files excluded via `EXCLUDED_SOURCE_FILE_NAMES` (DockedRegion, LoupeView, MarqueeOverlay, SaveSurfaces, SelectionActionBar). The unrestricted macOS test build cannot compile the existing iOS snapshot API.
- Compiled the baseline `a525b08` SessionStore with `swiftc`, created a temporary on-disk SwiftData store, then opened it with the new model in another process. Untitled 1, Layer 1, 레이어 2 and Reference remained literal without provenance. This checks the schema, not image decoding.
- `xcodebuild test -scheme Dotorixel -destination 'platform=iOS Simulator,name=iPad Pro 11-inch (M5),OS=26.4'` passed 826 tests in 145 suites. Reviewed and updated the Korean timeline snapshot showing 레이어 1 in place of Layer 1.
- Locale tests inject en, ko and ja. SaveFlow tests cover untouched and explicit titles including the same suggestion. Accessibility labels and text field wiring were reviewed in code. Physical devices, VoiceOver, manual keyboard input, system language changes and portable file exchange were not tested.

## Review follow-up — 2026-12-27

Issue 086 requires deletion to leave the next number unchanged. At `83be3f7` a literal レイヤー 3 forced the next automatic name to 4 but the core incremented its counter only from 3 to 4. After deleting that layer, the regression test observed 4 and Layer 4 instead of 5 and Layer 5 both immediately and after a SwiftData round trip.

- The Apple binding increments by one. Only when a number is skipped, reconstruct the document with the assigned number inside the pending edit, add the layer, then adopt the result. History and session storage use the same document counter. This copies the frame grid and any reference on collision. The ordinary path still edits in place. No shared Rust or binding changes.
- Regression tests cover both deletion paths, consecutive Korean and Japanese literal collisions, English display, original names, frame pixels, and undo/redo of the addition and deletion. Undoing the addition restores the old counter. Redo restores the assigned number plus one.
- macOS `xcodebuild test -scheme Dotorixel -destination 'platform=macOS'` with the five iOS snapshot exclusions above passed 785 tests in 139 suites.
- `xcodebuild test -scheme Dotorixel -destination 'platform=iOS Simulator,name=iPad Pro 11-inch (M5),OS=26.4'` passed 828 tests in 145 suites, including the Korean timeline snapshot. No hardware or large-document memory profiling was performed.
