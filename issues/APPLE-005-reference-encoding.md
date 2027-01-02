---
title: Abort session saves on reference encoding failure
status: done
created: 2027-01-02
track: apple
parent: SHARED-003
---

A10 prerequisite following [APPLE-004](APPLE-004-reference-persistence.md). Protect new and existing records, workspace and retries across a failed reference encoding. Preserve selective saves and intentional removal.

## Results

| File | Description |
| --- | --- |
| [SessionPersistence.swift](../apple/Dotorixel/Persistence/SessionPersistence.swift) | Prepare each selected write before mutating the shared SwiftData context. A missing reference maps to nil. An encoder error escapes save. |
| [B2PersistenceTests.swift](../apple/DotorixelTests/B2PersistenceTests.swift) | Replace the APPLE-004 diagnostic with isolated disk assertions, including dirty tracking through the real AutoSave path. |

### Key decisions

Use the existing insertion and dirty-ID rules. A missing record must be written even for a workspace-only save. Skip encoding clean existing documents. Hold the selected tabs, fetched records and encoded references until preparation succeeds. This keeps each encoding to one call per write and keeps the context clean on encoder failure. All prepared PNGs coexist until application. The existing AutoSave catch restores dirty IDs and retries on a later flush. No new timer or error UI.

### Evidence

Baseline eaca30c on ddoramgee/apple/shared003-png. The test-only APPLE-004 bridge supplies blink from the real B2Reader. Truncate the 3×2 source to 23 RGBA bytes in a snapshot. The invalid snapshot is artificial. The encoder, session store, on-disk reads and retry are real.

- Red on macOS before the fix. Both insert and update returned successfully. The new document and workspace appeared on disk. A later failing tab let an earlier changed document and a new tab through, lost the prior PNG, changed layers, timestamps and workspace, and left incorrect document contents after a workspace-only save. The regression reported 20 failed expectations.
- Green after the fix. Both saves throw AppleError. A new store remains empty. For a populated store, a fresh container sees identical document IDs, names, layers including Cel pixels, modification times, reference PNG, tab order, active index, viewports and shared state. Reuse of the same actor shows no extra tab. A subsequent workspace-only save with a malformed clean reference succeeds and preserves the original rows.
- A separate AutoSave flush keeps the failed edit pending and the prior reference intact. A second flush without another dirty mark writes the corrected source. Intentional removal then reopens with no reference and unchanged pixel layers. Ordinary insertion without a reference remains valid.

### Reproduction

Use the [APPLE-004 setup](APPLE-004-reference-persistence.md#reproduction) with the generated Earth resource, verified corpus link, temporary macOS host home and a fresh disk directory per test. Xcode 27.2, arm64 macOS 27.2.1. Run the focused macOS command with the regression on the original persistence file and again after the change. Run the full command without the filter. The five iOS-only snapshot sources remain excluded on macOS as in APPLE-003. Regenerate the simulator scheme without the macOS home override.

```sh
export CARGO_PROFILE_RELEASE_STRIP=none
mac_test() {
  xcodebuild test -project apple/Dotorixel.xcodeproj -scheme Dotorixel -destination 'platform=macOS,arch=arm64' 'EXCLUDED_SOURCE_FILE_NAMES=DockedRegionSnapshotTests.swift LoupeViewSnapshotTests.swift MarqueeOverlaySnapshotTests.swift SaveSurfacesSnapshotTests.swift SelectionActionBarSnapshotTests.swift' "$@"
}
mac_test -only-testing:DotorixelTests/B2PersistenceTests
mac_test
```

Simulator commands use the same products for the second invocation. Select SaveFlow suites by their Swift type names.

```sh
ipad_test() {
  xcodebuild -project apple/Dotorixel.xcodeproj -scheme Dotorixel -destination 'platform=iOS Simulator,name=iPad Pro 11-inch (M5),OS=26.4' "$@"
}
ipad_test test -only-testing:DotorixelTests/B2PersistenceTests -only-testing:DotorixelTests/B2ReaderTests -only-testing:DotorixelTests/SessionPersistenceTests -only-testing:DotorixelTests/ReferenceImageImportTests -only-testing:DotorixelTests/AutoSaveTests
ipad_test test-without-building -only-testing:DotorixelTests/SaveFlowCloseDecisionTests -only-testing:DotorixelTests/SaveFlowDialogResolutionTests -only-testing:DotorixelTests/SaveFlowBrowserTests
```

macOS passed 798 tests in 141 suites including the 180-case reader run. The simulator passed 61 tests in five suites plus 17 SaveFlow tests in three suites. Both new regression paths passed on both destinations. Repository checks passed with `bun run check` and markdownlint on staged Markdown.

### Limits

Original PNG preservation remains open. The three APPLE-004 fixtures still re-encode on save. No schema, corrupt-record recovery, user notification, Web or shared code changes. This investigation covers an encoder error before mutation. It does not cover later disk failures, resource exhaustion, device behavior, separate process restarts for this fix or stage 3 publication isolation. Keep A10, SHARED-003 and Web 1.3 open.
