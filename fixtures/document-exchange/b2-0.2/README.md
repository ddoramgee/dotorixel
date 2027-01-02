# SHARED-003 B2 0.2 fixtures

Web owns this experimental pack for Rust, Web and Apple. Use one byte corpus and one manifest in all three consumers. The [prototype contract](../../../docs/notes/document-validation-draft.en.md#shared-fixture-plan) defines the shared plan. The `.b2` extension is a fixture label. The header selects the format.

## Materialize and verify

The [manifest](manifest.json) pins each file's length and SHA-256 and records the expected Document or error family. The manifest lists the required [checked-in samples](samples/). Sample verification rejects missing and unexpected files. Generate the full set into a temporary directory. This keeps the large PNG, incompressible files and their boundary mutations outside Git.

Run from the repository root. Use Python 3.14.5 with zlib 1.2.12 for byte reproduction and FFmpeg for independent decoding of the filtered Earth PNG. The Earth preparation uses Chromium 145.0.7632.6 from the repository's locked Playwright. The source is [The Blue Marble, NASA/Apollo 17 crew, 1972](https://commons.wikimedia.org/wiki/File:The_Earth_seen_from_Apollo_17.jpg), identified as public domain in the United States.

```sh
fixtures=fixtures/document-exchange/b2-0.2
work=$(mktemp -d)
curl -fLsS 'https://upload.wikimedia.org/wikipedia/commons/9/97/The_Earth_seen_from_Apollo_17.jpg' -o "$work/earth.jpg"
node "$fixtures/prepare-earth.mjs" "$work/earth.jpg" "$work/earth.png"
python3 -B "$fixtures/generate.py" "$work/corpus" --earth-png "$work/earth.png"
python3 -B "$fixtures/verify.py" "$work/corpus"
python3 -B "$fixtures/verify.py" "$fixtures/samples" --samples
python3 -B "$fixtures/test_samples.py"
```

If the Chromium binary is missing, install it with `bun run playwright install chromium` after installing the locked dependencies. The preparation script checks the JPEG SHA-256 and archived RGBA digest. The generator requires the exact 19,039,344-byte PNG and its pinned digest. A different browser build or compression library can change encoded bytes. Use the manifest to detect drift.

The Earth Cels, dimensions, opacity and placement match [WEB-005](../../../docs/research/web-005-007.md#web-005). The independent verifier checks the four historical Cel digests and the natural-resolution 36,024,000-byte RGBA digest. The noise fixture reproduces the 62,947,407-byte encoded workload with seeded synthetic pixels and valid JSON whitespace. It exercises the prior 33 MiB gzip-cap regression using a pinned B2 0.2 file.

## Consume the manifest

- For a Document, compare all IDs and ordered Frames and Layers. The `document` entries for the named examples contain the complete metadata and each Cel's RGBA SHA-256 keyed by Frame ID under its Layer. For larger cases use the metadata hash and the full grid hash.
- Compute `metadataSha256` over compact UTF-8 JSON with recursively sorted keys, literal Unicode and the fields in the Document projection excluding the transport-only `bufferCount` and per-Layer `cels`. Reference metadata stays under its Layer. Use the same numeric representations as the sample manifest for this projection.
- Compute `celGridRgbaSha256` over the full raw Cel bytes in bottom-first Pixel Layer order and declared Frame order, including zero Cels and all repeated values. The empty grid hashes zero bytes. `distinctBuffers` describes the encoded nonzero pool. Hash the exact retained PNG separately from its decoded row-major RGBA.
- For an error, assert the `family` and use `reason` to locate the intended failing invariant. The reason names belong to this corpus. The malformed payload cases use updated outer sizes and CRC unless their purpose is to test framing or integrity. `base` names the valid control. The checksum mutations include a deliberate valid remap behind a stale CRC. The verifier also repairs that CRC privately to confirm the payload would otherwise be accepted with changed pixels.
- `png-ancillary-expansion` supplies an explicit 1 MiB decoded zTXt test budget. The source is a 3×2 PNG with a valid compressed comment that expands to 1 MiB + 1. This case requires budget injection. The fixture verifier also uses 1 MiB when no override is supplied, as exercised by the valid `png-ztext-default-budget` fixture. The contract leaves production ancillary budgets to resource verification.
- `json-depth-16` reaches shape validation and fails for the unknown probe field. `json-depth-17` and `json-tokens-over-limit` fail during preflight. The latter has 100,001 array scalars, enough to exceed the cap regardless of punctuation accounting. Exact token-boundary acceptance requires the shared parser to define its counting unit.

The offline verifier imports no generator or product code. It compares pinned bytes, identifies the first failing invariant, reconstructs the ordered Document projection and independently checks the worked example, WEB-002 and the historical Earth inputs. Some caps constrain each other. Since `K ≤ N`, a canonical `U > 64 MiB` also implies `C > 64 MiB`. The corpus separately exercises a full 64 MiB logical grid with zero, one, 255 and 256 stored buffers, and one surplus byte in a stream whose metadata declares the maximum allowed output. Likewise, the reference pixel and decoded-byte caps coincide for RGBA8.

## Adapter scenarios to run with the pack

These are future Rust and shell tests. Use the same pinned input in both directions where applicable.

| Scenario | Inputs and readings |
| --- | --- |
| Namesake and independent edit | Use `seed` and `blink` for Web → Apple → Web and Apple → Web → Apple. Open beside an existing namesake. For 씨앗, confirm the hidden blue Cel on opening, show 점 for the composition check, then show and select 바탕, erase its red pixel and add layer 7 directly above it. For 깜박임, paint only nil A on 빛. Use the edited fixtures as Document oracles. Verify fresh local identity, the expected edit target and the absence of imported selection, panel state and History. Start with a source Floating Selection and Web gallery material to verify pre-commit pixels and the exclusion notice. |
| Shared edits and equality | Open `shared`, compare the ordered Cels, edit Upper/B and compare `shared-edited`. Check Lower/C and all other Cels, undo, redo and reopen. On fresh copies, write to a null Cel and a duplicated Frame and compare their siblings, prior snapshot and original file. Inject an equal hash for the two transparent RGB buffers, require exact equality checks and exercise the collision-work limit under a controlled budget. |
| Naming provenance | Use the same English display strings in `names-auto-reference` and `names-custom-reference`. Open in a different locale, switch language, save and reopen on both shells. Verify the custom names verbatim and locale-sensitive display of the numbered Pixel Layer and automatic Reference Layer. Use all four kind and missing-marker mutations to verify strict decoding and no publication on failure. |
| References and persistence | Save and reopen `blink`, `earth` and `reference-only` through real local stores. Compare the exact PNG bytes and decoded pixels at the local persistence and binding boundaries, including orientation and placement. Exercise an oriented local JPEG separately, with one normalization and byte retention on later saves. Where an adapter lacks reference-only support, require an unsupported-capability result and preserved source. |
| Intake and memory | Replay a valid file through an unknown-size source. Replay short and excess bytes with known and unknown size. Withhold exactly one byte of required working room and expect a resource failure before the affected allocation, then admit the same input with adequate room. Account for live workspace, read and decode, binding, materialization and save reservations. Run the ancillary budget probe by injection. |
| Failure isolation | Inject failures at read, decode, binding, staging, storage and commit, then cancel and cause stale completion at chunk boundaries and just before publication. Keep Playback, active interactions and a pending save in the recipient. Compare source bytes, workspace and durable records to a control session, allow a newer edit and the original save to finish, and require a valid retry to publish once. Exercise the same isolation for malformed files and a small-profile reader opening 320×180 or 320×256. |

Future profiles need their own axis and area boundary cases and pixel-preserving round trips. B1 remains the separate performance control. This pack verifies the fixture bytes and oracles. Rust, WASM and UniFFI result parity, actual Web and Apple adapters, persistence, collision and allocation budgets, cancellation, failure isolation, cross-platform round trips and product approval remain pending.
