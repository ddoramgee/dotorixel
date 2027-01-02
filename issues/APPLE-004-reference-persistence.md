---
title: Trace B2 reference persistence on Apple
status: done
created: 2027-01-02
track: apple
parent: SHARED-003
---

A10 prerequisite after [APPLE-003](APPLE-003-b2-reader.md). Compare B2 reference bytes and semantics through isolated disk saves and restoration. Investigation only.

## Results

**All three originals change on the first save.** The [preservation requirement](../docs/notes/document-validation-draft.en.md#reference-only-documents-and-png-preservation) remains unmet. The reader hands Swift the exact bytes. The first representation without a PNG is the captured document. The first comparable different PNG is on disk. Reopening and rewriting reproduce that disk PNG byte for byte.

| File | Description |
| --- | --- |
| [B2PersistenceTests.swift](../apple/DotorixelTests/B2PersistenceTests.swift) | Disk probes, direct Data comparisons, SHA-256, hydration, edit controls and encoder fault injection |
| [ReferenceImageImportTests.swift](../apple/DotorixelTests/ReferenceImageImportTests.swift) | Share the existing oriented JPEG generator with the disk test |

### Observed stages

Each letter denotes a byte sequence in the digest table. A dash means no PNG field. RGBA and the fields below matched at candidate, pre-save, both records and hydrated workspace. Compared input PNG bytes directly to Swift and each record, and compared the two complete stored references. The tests report original equality diagnostically so a green run does not imply preservation.

| B2 0.2 | Input | Swift candidate | Pre-save | Disk 1 | Hydrated | Disk 2 | RGBA | Natural px | x, y, scale, quarter turns | Reference name and origin |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| earth | E | E | — | F | — | F | G | 3000×3002 | 34, −24, 0.0625, 1 | Apollo 17, custom |
| blink | B | B | — | C | — | C | D | 3×2 | 1, 2, 2, 1 | 밑그림, custom |
| reference-only | B | B | — | C | — | C | D | 3×2 | 1, 2, 2, 1 | Reference, automatic |

| Sequence | Bytes | SHA-256 |
| --- | ---: | --- |
| E | 19039344 | `78e7dc04afd6d53ac8803636070cce100d1b39ac6a6e65e3dd53249c777f6d8d` |
| F | 17313893 | `ee96c974470806048c0940c20da01ff92d8782116197deab9cf7f33451da31e9` |
| G | 36024000 | `e649484690443ac29726af5580915a5aedbb7f7698e5ace50f456ad9db2ac331` |
| B | 76 | `199eb1ab182c0bc8b492a88cc9e6e8c9818ce72c291b24559beac2dc9ca53e68` |
| C | 94 | `447ef884f9997e153cfd5047611b5d7f478e83e5ba2ee4c945b474bdb094db13` |
| D | 24 | `a9bbd2d9b88150f3de3062e76520a0b04c9c9091121919e518b7cc18678450df` |
| Same-ID replacement PNG | 94 | `1da561c25263fd2bbe6d02ef374d69430e92615fc2dde11e1fd0e97b401da098` |
| Replacement RGBA | 24 | `81688c48bb66a53b89f7cfd3594f8b68e4b0db488f30f5542feb1e2127a8117c` |
| Oriented JPEG → PNG (both) | 292 | `4ebbb3a9b2aa423426f8a7e28eef41ba6b344c30282d2a9ea8064574a7a0e011` |
| Oriented RGBA (both) | 3200 | `93f1bc1bfd776dfef2a88653bb319237551b3a7cfc9afba76521b8c68bfdcf7f` |

### Evidence and controls

The test extracts the PNG at its signature with the manifest length and checks both file and PNG hashes before comparing. Real B2Reader → generated UniFFI → AppleDocument. A test-only bridge captures the document and maps origins by ID, supplies local tab state and hydrates Workspace. Only the normal Workspace snapshot enters SessionPersistence.save with all tabs dirty. No original bytes are supplied to storage. Every read uses a fresh disk ModelContainer. SessionPersistence.restore → Workspace(restoring:) → toSnapshot exercises live reconstruction. No product B2 publication path exists.

- After saving blink, a real placement change to (5, −2, 3, 1) and then a name-only snapshot edit to New each kept C and D. A test-only same-ID, same-size source change flipped the first red byte and produced the replacement hashes above. Each was reopened and compared. Native file replacement allocates a new ID.
- The native file path imported oriented.jpg (40×20 red-left, blue-right, EXIF 6) over that reference. The reopened source was 20×40, red above blue, custom name, placement (2, 0, 0.2, 0). Both saves matched exactly. Stable bytes do not prove a single encoding.
- **Injected invalid snapshot only.** Removing one byte from blink RGBA (23 instead of 24) threw AppleError in the encoder. Passing that snapshot to save returned success on insert and on update of a previously valid session record. Both rows retained two pixel layers and had no reference on disk or after hydration. No spontaneous encoder failure occurred. No real resource exhaustion or disk failure was simulated.
- **Code explanation.** [Capture](../apple/Dotorixel/State/DocumentSnapshot.swift) retains RGBA. [SessionPersistence](../apple/Dotorixel/Persistence/SessionPersistence.swift#L248-L277) encodes on every reference rewrite and converts errors to nil. Insert and update both consume that optional. Restore decodes and drops the encoded representation from the live snapshot. An unchanged subsequent encoding is a codec result.

### Proposed minimum change pending approval

1. Retain validated original bytes with immutable reference source identity through capture, hydration and history. Populate from the reader or stored PNG, reuse the existing sourcePng field and keep a legacy RGBA fallback. For a local non-PNG encode and verify oriented RGBA once, then retain that PNG. Invalidate on source replacement even with the same layer ID or identical pixels. Preserve on rename and placement. Budget compressed bytes alongside RGBA and avoid repeated FFI copies. Check binding and history ownership before choosing the backing type.
2. Distinguish absence from failure. Prepare required encodings before mutating records. Throw on failure, discard failed context changes on save error and leave the candidate unpublished. Keep existing corrupt-record recovery separate.
3. Require direct original equality on both writes for all three inputs, same-ID replacement including different encodings of identical pixels, undo/redo, name provenance, a single local normalization and unchanged source file. Require no inserted row or changed prior row after failure and retry. Test legacy reopen and memory cost. These are proposed acceptance checks. A10, SHARED-003 and Web 1.3 remain open. No UI, stage 3, production or schema changes.

### Reproduction

Baseline ca4855d, arm64 macOS 27.2.1, Xcode 27.2 (27B52). From the repository root, follow [APPLE-003](APPLE-003-b2-reader.md#reproduction) through binding generation and the corpus symlink. Read-only corpus check verified 180 files (43 valid, 137 errors). Earth is optional in regular builds. Generate two temporary specs with the same Earth resource. Only the macOS spec redirects the host default.store. Run the commands in one shell.

```sh
set -e
export CARGO_PROFILE_RELEASE_STRIP=none
d=$(mktemp -d)
mkdir "$d/home"
python3 -B fixtures/document-exchange/b2-0.2/verify.py apple/build/b2-corpus
cp apple/build/b2-corpus/earth.b2 "$d/earth.b2"
awk -v earth="$d/earth.b2" '
  { print }
  /^      - path: DotorixelTests$/ {
    print "      - path: " earth
    print "        buildPhase: resources"
  }
' apple/project.yml > "$d/ipad.yml"
awk -v home="$d/home" '
  { print }
  /^    test:$/ {
    print "      environmentVariables:"
    print "        CFFIXED_USER_HOME: " home
  }
' "$d/ipad.yml" > "$d/mac.yml"
xcodegen generate --project-root apple --project apple --spec "$d/mac.yml"
xcodebuild -project apple/Dotorixel.xcodeproj -scheme Dotorixel -derivedDataPath "$d/dd" -destination 'platform=macOS,arch=arm64' 'EXCLUDED_SOURCE_FILE_NAMES=DockedRegionSnapshotTests.swift LoupeViewSnapshotTests.swift MarqueeOverlaySnapshotTests.swift SaveSurfacesSnapshotTests.swift SelectionActionBarSnapshotTests.swift' build-for-testing
products="$d/dd/Build/Products"
xcodebuild test-without-building -xctestrun "$products"/Dotorixel_macosx*.xctestrun -destination 'platform=macOS,arch=arm64'
for phase in write read; do
  file="$products/$phase.xctestrun"
  cp "$products"/Dotorixel_macosx*.xctestrun "$file"
  plutil -insert DotorixelTests.EnvironmentVariables.B2_PROBE_DIR -string "$d" "$file"
  plutil -insert DotorixelTests.EnvironmentVariables.B2_PROBE_PHASE -string "$phase" "$file"
  xcodebuild test-without-building -xctestrun "$file" -destination 'platform=macOS,arch=arm64' -only-testing:DotorixelTests/B2PersistenceTests
done
xcodegen generate --project-root apple --project apple --spec "$d/ipad.yml"
sim=$(xcrun simctl create "APPLE-004-$(uuidgen)" com.apple.CoreSimulator.SimDeviceType.iPad-Pro-11-inch-M5-12GB com.apple.CoreSimulator.SimRuntime.iOS-26-4)
xcodebuild test -project apple/Dotorixel.xcodeproj -scheme Dotorixel -derivedDataPath "$d/dd" -destination "platform=iOS Simulator,id=$sim" -only-testing:DotorixelTests/B2PersistenceTests -only-testing:DotorixelTests/B2ReaderTests -only-testing:DotorixelTests/SessionPersistenceTests -only-testing:DotorixelTests/ReferenceImageImportTests -only-testing:DotorixelTests/AutoSaveTests -only-testing:DotorixelTests/SaveFlowCloseDecisionTests -only-testing:DotorixelTests/SaveFlowDialogResolutionTests -only-testing:DotorixelTests/SaveFlowBrowserTests
xcrun simctl delete "$sim"
(cd apple && xcodegen generate)
```

macOS passed 797 tests in 141 suites including the full reader corpus, excluding the five iOS-only snapshot sources as in APPLE-003. Separate macOS test hosts wrote (PID 13255) and reopened then resaved (13294) the same three stores. The reader reran for comparison only in the second process. Independent read-only SQLite extraction of ZDOCUMENTRECORD.ZSOURCEPNG and FFmpeg RGBA decode confirmed the final hashes and direct byte comparisons. An initial method filter selected zero tests and was discarded. Use the suite selector above.

iPad Pro 11-inch (M5), iOS 26.4 simulator passed 52 tests in four suites including bundled samples and separately bundled Earth. All listed hashes and controls matched macOS. Fresh containers only on simulator. Physical devices, iPad process restart, full 180-case iPad coverage, original JPEG file integrity after import and real-world resource limits remain unverified.

Repository checks used `bun install --frozen-lockfile --ignore-scripts`, `bun run wasm:build`, `bun run paraglide-js compile --project ./project.inlang --outdir ./src/lib/paraglide`, `bun run check` and markdownlint on changed Markdown. The initial check lacked generated Web modules. After generation it reported zero errors and warnings.
