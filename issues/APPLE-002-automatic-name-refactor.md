---
title: Clarify automatic layer history and explicit title edits
status: done
created: 2026-12-27
track: apple
---

## Scope

Follow up on [APPLE-001](APPLE-001-automatic-names.md) after PR #401. Keep one history-aware owner for automatic layer names and project only live names into snapshots. Make multilingual number selection and explicit title edits visible at their call sites. Preserve stored fields, identifiers, counters and legacy behavior.

## Acceptance

- Verify display and snapshot membership across deletion, undo, redo and reference replacement.
- Check SwiftData restoration, multilingual collisions and unchanged versus retyped titles, including empty input and cancellation.
- Run the iPad simulator and macOS regression suites.

## Results

| File | Description |
| --- | --- |
| `EditLifecycle.swift` | Keep automatic names by ID across history and select live pixel and reference names at capture. |
| `AutomaticName.swift`, `Workspace.swift`, `EditLifecycle.swift` | Use `firstAvailableNumberAcrossLocales` for both counters without changing number selection. |
| `SaveDialog.swift`, `ContentView.swift`, `SaveFlow.swift`, `SessionPersistence.swift` | Carry `TitleEdit` from field to storage. A write, including empty input or the original suggestion, clears automatic provenance. |
| `AutomaticNameTests.swift`, `SaveFlowTests.swift`, `SessionPersistenceTests.swift`, `LocalizationTests.swift` | Assert snapshot membership through deletion and replacement history, exercise five title cases and update callers. Remove the reviewed localization comment. |

### Verification

- Built `cargo build -p dotorixel-apple` and ran `target/debug/uniffi-bindgen generate --library target/debug/libdotorixel_apple.dylib --language swift --out-dir apple/generated`. All six ignored files matched a second generation. Generated the Xcode project with `xcodegen generate --spec apple/project.yml`.
- Ran `apple/scripts/build-rust.sh` with `PLATFORM_NAME=macosx` and `PLATFORM_NAME=iphonesimulator`. Checked library copies against the corresponding Cargo release builds with `cmp`.
- Xcode 27.2, `xcodebuild test -project apple/Dotorixel.xcodeproj -scheme Dotorixel -destination 'platform=macOS,arch=arm64'` passed 787 tests in 139 suites. As in APPLE-001, `EXCLUDED_SOURCE_FILE_NAMES` omitted five iOS-only snapshot sources on macOS (DockedRegion, LoupeView, MarqueeOverlay, SaveSurfaces and SelectionActionBar).
- `xcodebuild test -project apple/Dotorixel.xcodeproj -scheme Dotorixel -destination 'platform=iOS Simulator,name=iPad Pro 11-inch (M5),OS=26.4'` passed 830 tests in 145 suites, including view snapshots.
- SaveFlow and in-memory SwiftData tests verify title intent and restoration. Field wiring was reviewed in code. No physical device, manual keyboard, or VoiceOver pass was performed. The session schema and platform feature matrix are unchanged.
