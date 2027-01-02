---
title: Validate B2 documents through Swift and UniFFI
status: done
created: 2027-01-02
track: apple
parent: SHARED-003
---

## Scope

A10 prerequisite only. Use [SHARED-003](SHARED-003-document-validation.md) at a41741c and its unchanged B2 0.2 manifest. Test the Swift file reader, typed errors, independent AppleDocument edits and name resolution through generated bindings. Check all 21 samples and all 180 regenerated cases on macOS and samples on simulated iPad. Include cancellation and resource retries. Exclude publication, persistence and UI. Keep Web 1.3 open.

## Results

| File | Responsibility |
| --- | --- |
| `apple/src/b2.rs`, `apple/src/lib.rs` | Bound input, pass cancellation to the shared reader, pair origins by Layer ID, expose an independent document, original PNG and typed diagnostics |
| `apple/Dotorixel/Data/B2Reader.swift` | Serialize reads off the main actor, forward task cancellation and map naming provenance |
| `apple/DotorixelTests/B2ReaderTests.swift`, `apple/project.yml` | Bundle the shared samples and independently project Swift values using CryptoKit and sorted compact JSON |

### Reproduction

Baseline a41741c, arm64 macOS 27.2.1, Xcode 27.2 (27B52), Swift 6.4.2, Rust 1.89.0, Python 3.14.5. Use the [pack instructions](../fixtures/document-exchange/b2-0.2/README.md) for generation, verification and the sample mutation test. This run reused the pinned prepared Earth PNG and regenerated every B2 file. Run from the repository root with the generated corpus in `$work/corpus`.

```sh
mkdir -p apple/build
ln -s "$work/corpus" apple/build/b2-corpus
cargo build -p dotorixel-apple
target/debug/uniffi-bindgen generate --library target/debug/libdotorixel_apple.dylib --language swift --out-dir apple/generated
(cd apple && xcodegen generate)
export CARGO_PROFILE_RELEASE_STRIP=none
xcodebuild test -project apple/Dotorixel.xcodeproj -scheme Dotorixel -destination 'platform=macOS,arch=arm64' 'EXCLUDED_SOURCE_FILE_NAMES=DockedRegionSnapshotTests.swift LoupeViewSnapshotTests.swift MarqueeOverlaySnapshotTests.swift SaveSurfacesSnapshotTests.swift SelectionActionBarSnapshotTests.swift'
xcodebuild test -project apple/Dotorixel.xcodeproj -scheme Dotorixel -destination 'platform=iOS Simulator,name=iPad Pro 11-inch (M5),OS=26.4' -only-testing:DotorixelTests/B2ReaderTests
```

The full macOS case is explicitly skipped without the corpus. As in APPLE-002 the unfiltered macOS build fails to compile existing iOS snapshot APIs. Use the five exclusions above only on macOS. The environment override avoids a dyld misaligned LINKEDIT failure in release proc macros. Regenerating the six ignored binding files twice produced identical bytes.

### Resource observations

A separate local Swift probe linked to the same generated bindings and macOS release library ran each of the 43 valid inputs in a fresh process. It sampled Darwin `getrusage(RUSAGE_SELF).ru_maxrss` immediately before reading, after 256 KiB appends, after `finish()`, and after requesting each Cel and reference RGBA separately. These are cumulative high-water marks in bytes, including runtime and allocator overhead. Decode and candidate transfer (including PNG) share a single FFI call.

| Case | Start | Input | Decode and candidate | Pixel retrieval |
| --- | ---: | ---: | ---: | ---: |
| encoded-below-limit | 6078464 | 102481920 | 274268160 | 275742720 |
| png-area-below-limit | 6078464 | 6619136 | 74383360 | 277889024 |
| earth | 6078464 | 39845888 | 124026880 | 232947712 |

The first row reached the highest input and candidate peaks, the second the highest pixel retrieval peak. The 64 MiB file cap applies during streaming, including unknown lengths. The adapter probes one excess byte and forwards the core's default 1 MiB ancillary budget. Working limits cover input length and core reservations. Reallocation, UniFFI copies, Swift objects and an existing workspace need separate headroom. A real allocation failure in generated code or process termination is outside the injected budget test. No production budget, device limit or cancellation latency follows from these measurements.

A separate Swift task probe cancelled the real reader during Earth PNG processing. Requests after 50, 100 and 150 ms returned the typed cancelled family at the reference PNG stage. Earlier requests during intake threw Swift CancellationError. A fresh retry returned City. Timing is observational and excluded from deterministic assertions.

### Verification

| Swift run | Expected documents / errors | Observed documents / errors | Detailed | References | Missing / mismatched |
| --- | --- | --- | ---: | ---: | --- |
| macOS samples | 11 / 10 | 11 / 10 | 11 | 5 | None |
| macOS regenerated (includes samples) | 43 / 137 | 43 / 137 | 13 | 15 | None |
| iPad Pro 11-inch M5 simulator, iOS 26.4 samples | 11 / 10 | 11 / 10 | 11 | 5 | None |

The initial full-pack inventory assertion rejected the generated manifest alongside the 180 files. The final check also requires that manifest to match the pinned bytes before reading. Swift metadata, full Cel grid hashes, logical and distinct nonzero counts matched for all 43. All 13 detailed projections including Cel digests matched. All 15 reference PNG lengths, PNG and decoded RGBA digests matched and 28 documents had no PNG. Error family and reason matched throughout (57 Invalid Document, 48 Malformed, 24 Profile exceeded, 5 Unsupported version or feature, 3 Wrong signature). Logs print each stage. The 320×180 probe retained both dimensions and the 256 maximum.

Both targets matched shared Upper/B and empty blink Light/A first edits against the edited examples and kept separately opened originals unchanged. Blink retained B/A/C at 80/160/240 ms. Korean display distinguished automatic and typed English names. One-byte-short reservations, task and native cancellation failed as expected and retries succeeded.

- macOS 793 tests in 140 suites passed with the exclusions above. Simulator 5 B2 tests passed. Physical devices and the full simulated corpus were not tested.
- Independent Python verification passed for samples and regenerated fixtures. `cargo test --workspace` passed 597 tests and skipped the opt-in pack. `B2_FIXTURE_CORPUS="$work/corpus" cargo test -p dotorixel-core --test document_exchange full_corpus_matches_the_manifest -- --ignored` passed separately.
- `cargo fmt --check`, `cargo clippy -p dotorixel-apple --all-targets -- -D warnings` and `bun run check` passed after generating WASM and Paraglide outputs.

A01 stays next. A10, SHARED-003 and Web 1.3 remain open. No workspace publication, storage, restart, live editing failure isolation or cross-platform round trip was attempted.

### PR #417 diagnostic coverage

The reader now requires the caller to choose a working budget. Only tests opt into unlimited core reservations. The Swift read size still includes one overflow probe at the 64 MiB boundary.

The [manifest](../fixtures/document-exchange/b2-0.2/manifest.json) supplies family and reason. The Apple test separately derives the remaining fields from the [validation order and profile](../docs/notes/document-validation-draft.en.md#initial-validation-profile) and [fixture mutations](../fixtures/document-exchange/b2-0.2/generate.py).

- Header covers identity, section lengths, encoded caps and checksum. Metadata covers JSON and Document invariants, including natural reference dimensions. Reference PNG covers presence, IHDR agreement, chunk checks and ancillary expansion. Gzip covers member integrity, output length and pool contents. No pinned invalid case first fails during reconstruction.
- The 24 profile cases were independently checked using little-endian header fields, JSON values and decoded zTXt. The wrapped lengths sum to 2³² plus the 28-byte header. Token preflight stops at 100,001. The two names occupy 1,025 and 1,026 UTF-8 bytes. The oversized grids declare 17 × 241 Cels and 256 × 256 × 4 × 4 × 65 bytes respectively.
- The [diagnostic contract](../crates/core/src/document_exchange/mod.rs) carries actual and maximum for fixed limits and both dimensions only for axis violations. The streaming [ancillary budget](../crates/core/src/document_exchange/reference_png.rs) reports exhaustion without a numeric pair even though the fixture expands to 1 MiB + 1. Expect 23 numeric pairs and seven dimension pairs. Assert absence everywhere else.
- A local negative control temporarily changed the observed stage for `crc-bit`, added a maximum to `crc-title`, removed the width for `canvas-320x180` and the actual duration for `duration-65535`, and changed the height for `png-height-over-limit`. All five failed their respective checks. The two sample mutations also failed in the sample run. All mutations were removed before verification.
- After removing the mutations, the same macOS exclusions and build override yielded 793 passing tests. Swift matched the 21 samples and all 180 regenerated inputs, including 21 header, 87 metadata, 17 reference PNG and 12 gzip errors. The iPad simulator passed the five B2 tests with 21 samples. The independent verifier rechecked both packs. Rust workspace tests, Apple Clippy, formatting, markdownlint and the repository check passed. The opt-in Rust corpus was not rerun for this Swift change.
