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
- **Before the fix (eaca30c).** Removing one byte from blink RGBA (23 instead of 24) threw AppleError in the encoder. SessionPersistence suppressed that error and reported successful saves for both an insert and an update. Both records retained two pixel layers and lost the reference on disk and after hydration.
- **After [APPLE-005](APPLE-005-reference-encoding.md#evidence).** The same injected failure now rejects both saves with `AppleError` before any record changes. The new store stays empty and the existing session keeps its reference. The only injected fault was the malformed input. We observed no spontaneous encoder failures and did not simulate memory exhaustion or disk errors.
- **Original PNG preservation remains open.** [Capture](../apple/Dotorixel/State/DocumentSnapshot.swift) retains RGBA. [SessionPersistence](../apple/Dotorixel/Persistence/SessionPersistence.swift#L262-L271) still encodes on every reference rewrite. Restore decodes and drops the encoded representation from the live snapshot. An unchanged subsequent encoding is a codec result.

### Follow-up

1. Retain validated original bytes with immutable reference source identity through capture, hydration and history. Populate from the reader or stored PNG, reuse the existing sourcePng field and keep a legacy RGBA fallback. For a local non-PNG encode and verify oriented RGBA once, then retain that PNG. Invalidate on source replacement even with the same layer ID or identical pixels. Preserve on rename and placement. Budget compressed bytes alongside RGBA and avoid repeated FFI copies. Check binding and history ownership before choosing the backing type.
2. APPLE-005 distinguishes absence from encoding failure and prepares required encodings before mutating records. Handling later store errors and keeping failed candidates unpublished remain open. Existing corrupt-record recovery is unchanged.
3. Require direct original equality on both writes for all three inputs, same-ID replacement including different encodings of identical pixels, undo/redo, name provenance, a single local normalization and unchanged source file. Require no inserted row or changed prior row after a failed save and verify that a corrected retry succeeds. Test legacy reopen and memory cost. APPLE-005 covers the injected encoder failure and retry. Original PNG preservation, A10, SHARED-003 and Web 1.3 remain open.

### Reproduction

Baseline ca4855d, arm64 macOS 27.2.1, Xcode 27.2 (27B52). From the repository root, follow [APPLE-003](APPLE-003-b2-reader.md#reproduction) through binding generation and the corpus symlink. Read-only corpus check verified 180 files (43 valid, 137 errors). Earth is optional in regular builds. Generate two temporary specs with the same Earth resource. Only the macOS spec redirects the host default.store. Run the entire block in an idle worktree using the default generated project. It starts a separate Bash process and prints the temporary directory for inspection. On exit it attempts to delete only the simulator created here and regenerate the default project, preserving any original failure status. Keep custom project changes elsewhere.

```sh
bash <<'APPLE_PROBE'
set -euo pipefail
unset CFFIXED_USER_HOME B2_PROBE_DIR B2_PROBE_PHASE
export CARGO_PROFILE_RELEASE_STRIP=none
d=$(mktemp -d)
echo "Probe directory $d"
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
probe_sim=
cleanup() {
  local result=$? cleanup_error=0
  trap - EXIT
  if [[ -n "$probe_sim" ]]; then
    xcrun simctl delete "$probe_sim" || cleanup_error=$?
  fi
  (cd apple && xcodegen generate) || cleanup_error=$?
  if (( result != 0 )); then exit "$result"; fi
  exit "$cleanup_error"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP
xcodegen generate --project-root apple --project apple --spec "$d/mac.yml"
xcodebuild -project apple/Dotorixel.xcodeproj -scheme Dotorixel -derivedDataPath "$d/dd" -destination 'platform=macOS,arch=arm64' 'EXCLUDED_SOURCE_FILE_NAMES=DockedRegionSnapshotTests.swift LoupeViewSnapshotTests.swift MarqueeOverlaySnapshotTests.swift SaveSurfacesSnapshotTests.swift SelectionActionBarSnapshotTests.swift' build-for-testing
products="$d/dd/Build/Products"
home=$(plutil -extract DotorixelTests.EnvironmentVariables.CFFIXED_USER_HOME raw "$products"/Dotorixel_macosx*.xctestrun)
[[ "$home" == "$d/home" ]]
cmp "$d/earth.b2" "$products/Debug/Dotorixel.app/Contents/PlugIns/DotorixelTests.xctest/Contents/Resources/earth.b2"
xcodebuild test-without-building -xctestrun "$products"/Dotorixel_macosx*.xctestrun -destination 'platform=macOS,arch=arm64'
for phase in write read; do
  file="$products/$phase.xctestrun"
  cp "$products"/Dotorixel_macosx*.xctestrun "$file"
  plutil -insert DotorixelTests.EnvironmentVariables.B2_PROBE_DIR -string "$d" "$file"
  plutil -insert DotorixelTests.EnvironmentVariables.B2_PROBE_PHASE -string "$phase" "$file"
  xcodebuild test-without-building -xctestrun "$file" -destination 'platform=macOS,arch=arm64' -only-testing:DotorixelTests/B2PersistenceTests
done
xcodegen generate --project-root apple --project apple --spec "$d/ipad.yml"
grep -q 'earth.b2 in Resources' apple/Dotorixel.xcodeproj/project.pbxproj
if grep -q CFFIXED_USER_HOME apple/Dotorixel.xcodeproj/xcshareddata/xcschemes/Dotorixel.xcscheme; then exit 1; fi
sim=$(xcrun simctl create "APPLE-004-$(uuidgen)" com.apple.CoreSimulator.SimDeviceType.iPad-Pro-11-inch-M5-12GB com.apple.CoreSimulator.SimRuntime.iOS-26-4)
probe_sim=$sim
echo "Probe simulator $probe_sim"
xcodebuild test -project apple/Dotorixel.xcodeproj -scheme Dotorixel -derivedDataPath "$d/dd" -destination "platform=iOS Simulator,id=$sim" -only-testing:DotorixelTests/B2PersistenceTests -only-testing:DotorixelTests/B2ReaderTests -only-testing:DotorixelTests/SessionPersistenceTests -only-testing:DotorixelTests/ReferenceImageImportTests -only-testing:DotorixelTests/AutoSaveTests -only-testing:DotorixelTests/SaveFlowCloseDecisionTests -only-testing:DotorixelTests/SaveFlowDialogResolutionTests -only-testing:DotorixelTests/SaveFlowBrowserTests
cmp "$d/earth.b2" "$products/Debug-iphonesimulator/Dotorixel.app/PlugIns/DotorixelTests.xctest/earth.b2"
APPLE_PROBE
```

In the original pre-fix run, macOS passed 797 tests in 141 suites including the full reader corpus, excluding the five iOS-only snapshot sources as in APPLE-003. Separate macOS test hosts wrote (PID 13255) and reopened then resaved (13294) the same three stores. The reader reran for comparison only in the second process. Independent read-only SQLite extraction of ZDOCUMENTRECORD.ZSOURCEPNG and FFmpeg RGBA decode confirmed the final hashes and direct byte comparisons. An initial method filter selected zero tests and was discarded. Use the suite selector above.

iPad Pro 11-inch (M5), iOS 26.4 simulator passed 52 tests in four suites including bundled samples and separately bundled Earth. All listed hashes and controls matched macOS. Fresh containers only on simulator. Physical devices, iPad process restart, full 180-case iPad coverage, original JPEG file integrity after import and real-world resource limits remain unverified.

Repository checks used `bun install --frozen-lockfile --ignore-scripts`, `bun run wasm:build`, `bun run paraglide-js compile --project ./project.inlang --outdir ./src/lib/paraglide`, `bun run check` and markdownlint on changed Markdown. The initial check lacked generated Web modules. After generation it reported zero errors and warnings.
