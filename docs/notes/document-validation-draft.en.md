# Opening an untrusted drawing file — Web 1.3 prototype contract

**Design review recorded 2027-01-02 against main `0d3be05`.** [SHARED-003](../../issues/SHARED-003-document-validation.md) selects experimental B2 0.2 for the first validation prototype. B1 is the benchmark control. Implementation and the shared fixtures await separate authorization. Product format approval and release are separate milestones.

[SHARED-002](../decisions/single-document-exchange.en.md) fixes the scope. One editable Document carries JSON metadata, one gzip stream for lossless Cel pixels and an optional separate PNG. Rust validates the Document and restores order, identities and references. Web and Apple own file access, UI, local identity, sessions and auto-save. Exchange places no full-file recompression requirement on auto-save.

## Why B2 for the prototype

**Local evidence only.** The comparison at `8ffac1e` and its replication and follow-up at `10ef05b` used the same experimental codec and sample of converted Aseprite files on one M2 Mac. B1 sends every full Cel. B2 sends distinct nonzero buffers and maps Cels to them in JSON.

- In the paired trials, Cat In Rain opened in about 27 ms with B2 versus 117 ms with B1. The mixed grid saved in about 204 ms versus 448 ms. All-distinct data took about 4% longer to save. The prototype targets repeated-frame performance.
- Both runs found 142 smaller and 97 larger B2 files among 239 eligible animations. Total bytes fell 24.05%, but the median saving was 79 bytes (median percentage 0.80%). Each file included the same small PNG. Eight of 247 animations had 65,535 ms Frames and were excluded from sizes.
- With shared buffers on restore, a 128² animation with 44 distinct nonzero buffers for 372 Cels opened in about 24 ms with B1 and 4.8 ms with B2 in both runs (Chromium WASM medians, ten warm trials each).
- All 70 animations without zeros or repeats grew. Finding duplicates also cost time on save. With separate buffers per Cel, the follow-up measured B2/B1 median open-time ratios of 1.22–1.89 across six all-distinct multi-Cel cases and both engines.
- Sharing often gave similar peaks for both packings. A native process running 32 paired cycles on 60 MiB of distinct noise reached a 2,004.5 MiB peak footprint. That observation cannot assign the cost to one packing or set a device budget.
- In a single-bit sweep of one small example per packing, 12 JSON changes silently remapped B2 Cels despite valid indices and gzip. B1 had zero such remaps. Each packing also accepted 643 changes classified as metadata changes with pixels intact. The frequency in real files is unknown.

The main timings cover in-memory Rust and Chromium WASM. The follow-up measured native file I/O separately. Neither study verified a live editor session, Apple bindings, target devices or the proposed header checksum.

## Existing constraints observed in source

| Evidence | Implication |
| --- | --- |
| [PixelCanvas](../../crates/core/src/canvas.rs) permits 1–256 per axis. [Document::from_grid](../../crates/core/src/document.rs) checks nonempty Layer and Frame axes, duplicate IDs, active IDs, Cel coverage and dimensions. It also normalizes the Reference Layer stack. Removing the last Pixel Layer can leave a Reference Layer alone. | Reject malformed relationships before normalization or insertion into [Cel maps](../../crates/core/src/layer.rs) that could overwrite duplicates. Preserve a valid [reference-only Document](#reference-only-documents-and-png-preservation). |
| [Core duration setter](../../crates/core/src/document.rs) trusts a u32. [WASM](../../wasm/src/lib.rs) and [Apple binding](../../apple/src/lib.rs) constrain edits to 1–60,000 ms. Apple checks finite opacity in [0,1]. WASM builder passes f32 opacity through to [Layer](../../crates/core/src/layer.rs). [Placement](../../crates/core/src/reference_placement.rs) requires finite position and positive finite scale and normalizes quarter turns. | Check raw numbers before rounding, narrowing, clamping or modulo. Reject invalid exchange data even if session recovery could repair it. |
| [Web file validation](../../src/lib/reference-images/import-validator.ts) and [Apple image importer](../../apple/Dotorixel/Reference/ReferenceImageImporter.swift) cap external reference files at 10 MiB. Apple also caps decoded RGBA at 64 MiB, including its [persistence binding](../../apple/src/lib.rs). [Web decode](../../src/lib/reference-images/decode-reference-blob.ts) creates a bitmap and canvas before RGBA readback. | External image limits do not define embedded PNG policy. Compressed size alone cannot budget decoding. |
| [Rust PNG helper](../../crates/core/src/export.rs) expects RGBA8 and checks decoded byte count using wide arithmetic before allocating the output. It reads PNG information first. | This alone cannot establish bounds for all decoder scratch space or preceding metadata. No shared exchange limits on counts, total bytes or working memory were found in the reviewed paths. |

## Prototype framing and integrity

Experimental B2 0.2 uses a fixed **28-byte header** followed immediately by JSON, optional PNG and exactly one gzip member, in that order. Offsets are zero-based and inclusive in this table. All integers are unsigned little-endian.

| Bytes | Meaning |
| --- | --- |
| 0–7 | ASCII `DOTORIXL`. File extensions and MIME hints cannot select a decoder. |
| 8–9, 10–11 | Major 0, minor 2. This exact experimental pair identifies B2 with a mandatory checksum. |
| 12–15, 16–19, 20–23 | Encoded byte lengths `J` (UTF-8 JSON), `P` (PNG) and `G` (gzip). Only `P` may be zero. |
| 24–27 | CRC-32/ISO-HDLC over the first 24 bytes followed by the exact JSON bytes. |

Reject the earlier 24-byte, 1.0 sketch and unknown version pairs. Reject experimental `W005` and `XCHTEST!` signatures. Reject a missing checksum. Never infer packing from missing fields or retry failed B2 input as B1.

1. Finalize section lengths before writing the checksum. Require exactly `S = 28 + J + P + G` bytes. The JSON starts at 28, the PNG at `28 + J` and gzip at `28 + J + P`. No padding or suffixes.
2. Compute one CRC over half-open ranges `[0, 24)` then `[28, 28 + J)`, skipping the checksum field. Include signature, version, all lengths, whitespace and escapes as stored. Never reserialize. Use reflected polynomial `0xEDB88320`, initial value and final XOR `0xFFFFFFFF` (ASCII `123456789` gives `0xCBF43926`, stored as `26 39 F4 CB`).
3. Read the signature and version first. For a recognized version, enforce length limits, check sums and conversions for overflow and compare any known file size with `S` before reserving even the JSON slice. Read exactly `J` bytes. Compare the checksum before parsing those same immutable bytes or decoding either payload. Reject a mismatch as corruption. Bad identity, unsupported version, impossible lengths or a limit may stop the read earlier.

**Checksum example.** For `DOTORIXL`, experimental version 0.2, `J = 2`, `P = 0`, `G = 20` and JSON bytes `7B 7D` (`{}`), expect `S = 50` and checksum bytes `68 28 5D A1`. This checks coverage and byte order only. The empty object must still fail schema validation.

The check detects accidental damage. Anyone can recompute it, so it provides no source authentication. The PNG and gzip bytes are outside this CRC and require their own validation. Every semantic and resource check still applies after a match.

## B2 Cel mapping

Use one strict UTF-8 JSON object. Reject duplicate keys after escape decoding, invalid Unicode, missing required fields, wrong types and lossy conversions. Keep raw numeric tokens until range checks complete. Plain `JSON.parse` alone loses duplicate keys and some numeric distinctions. Treat unknown fields, features and variants as unsupported to prevent silent loss on resave.

### JSON fields for shared fixtures

All fields listed for an object are required. Use explicit nulls where allowed. Reject invalid relationships before constructing maps.

| Object | Required fields and rules |
| --- | --- |
| Root | `name`, `untitledNumber`, `width`, `height`, `activeLayerId`, `activeFrameId`, `nextLayerNumber`, `layers`, `frames`, `bufferCount`. Use `null` for a custom title's automatic number. Preserve title and internal IDs. Each import gets a fresh local Document identity. |
| Frame | `id`, `durationMs`. Preserve array order. Require unique UUIDs and allow a single nil Frame UUID at any position. Both active IDs must resolve. |
| Layer | `id`, `kind`, `name`, `automatic`, `visible`, `opacity`. Require unique UUIDs in bottom-first order and finite opacity in [0, 1]. The `name` is always a UTF-8 string. The required `automatic` field is `null` for a custom name, a positive integer for an automatic Pixel Layer name and `true` for an automatic Reference Layer name. |
| Pixel Layer | `kind = "pixel"` adds `cels`, one ordered `{frameId, buffer}` per Frame. The enclosing Layer supplies the Layer ID. |
| Reference Layer | `kind = "reference"` adds `naturalWidth`, `naturalHeight`, `placement` and has no Cels. Placement has finite `x`, `y`, `scale` and integer `rotation` in clockwise quarter turns 0–3. Scale must remain positive and geometry finite after conversion to core f32. Allow one bottom Reference Layer and require its matching PNG. |

Names are UTF-8 strings and flags are booleans. Counts, indices, dimensions, durations and numbering require exact integer tokens. Dimensions, durations and assigned numbers must be positive u32 values. Require a positive u32 next Layer counter greater than every live automatic Pixel Layer number. An otherwise valid counter at u32 maximum exceeds the initial profile. Never wrap or silently renumber. Check values before rounding or narrowing.

### Canonical representation

1. For `L` Pixel Layers and `F` Frames, require exactly `N = L × F` associations. Each Pixel Layer in stack order has one row identified by Layer ID. Each row has exactly one pair of Frame ID and value per Frame in declared order. Check both axes and every pair before indexing. Reject duplicate, missing, extra or reordered entries. Never sort by UUID or substitute an ordinal for an ID.
2. Visit rows bottom first, then Frames in order. Each Cel is a full canvas of `B = width × height × 4` straight RGBA8 bytes, top left first, row-major, with no padding. Use JSON `null` **if and only if every byte is zero**. Restore a full zero Cel there. Preserve hidden Layers and RGB even at alpha zero.
3. For each other Cel, reuse the index of an exactly byte-equal buffer or append its bytes and assign the next zero-based index. Compare all bytes on a hash match. A collision must never merge unequal buffers. Store the distinct nonzero count `K` in JSON. Gzip the concatenation once. Buffer `i` occupies `[i × B, (i + 1) × B)` in inflated bytes only.
4. Require exact integer tokens for counts and indices, `0 ≤ K ≤ N` and `0 ≤ i < K`. Start `next` at zero and skip nulls. Accept `i < next` as reuse, increment on `i = next` and reject `i > next`. Finish with `next = K`. During inflation require exactly `K` complete buffers, all nonzero and pairwise distinct under full byte comparison. Reject any unused index, gap, stored zero, duplicate buffer, missing or surplus byte. A completely zero grid has `N` nulls, `K = 0` and one valid gzip member producing zero bytes.

Canonical order applies to the mapping and inflated buffers. JSON formatting and compressor output can vary. Every Cel remains independently editable. Either restore separate buffers or share immutable data and detach before any write, including writes to zero Cels. Rebuild the mapping on export. Sharing on disk never links edits across Cels, duplicates or History entries.

### Worked example

Use two 1×1 Pixel Layers and three Frames. The letters stand for stable IDs. Let A be the nil UUID. Each table entry abbreviates a pair with the Frame ID above it.

| Layer ID | B | A | C |
| --- | --- | --- | --- |
| Lower | 0 | `null` | 1 |
| Upper | 1 | 0 | `null` |

For `K = 2`, inflate exactly eight bytes, e.g. `07 00 00 00 08 00 00 00`. Both buffers are transparent and distinct. Change only Upper/B to `09 00 00 00`. After resave, expect Upper to read `[2, 0, null]`, Lower unchanged and `K = 3`. In the original JSON, flipping the digit for Upper/B from `1` to `0` also leaves a canonical table. Only the header check catches that accidental change before reconstruction.

### Reference-only Documents and PNG preservation

The prototype allows a lone bottom Reference Layer. Preserve the active Reference Layer and its PNG, at least one Frame, zero Pixel Layer rows and `L = N = K = 0`. Require one valid empty-output gzip member. The current Web store can reopen this shape. An adapter that cannot round-trip it must report unsupported capability and preserve the source. Reject an empty Layer stack. Never insert a blank Pixel Layer or drop the reference.

Preserve compliant original PNG bytes at natural resolution across exchange and local persistence. For a local non-PNG source, encode its oriented natural-resolution RGBA pixels once for exchange, verify the normalized PNG and preserve those bytes on later round trips. Keep the local source intact. Report unsupported transformations without flattening.

## Canvas dimensions and reader support

Supporting larger canvases is a follow-up development goal. The product currently supports **1–256 px on each axis**. Keep that range in the initial reader and writer profile. Leave the next size and release date open.

- **Representation.** Width and height are exact positive u32 integers. Reject zero, negative, fractional or out-of-representation dimensions as invalid Document data. Never round, wrap, clamp or resize to fit.
- **Reader profile.** Check each axis against the reader's supported range before narrowing to a core or binding type. For a known format, report a representable dimension beyond that range as **Profile exceeded**. Show the dimensions and supported range and suggest opening the original in a reader that supports that size. Stop before decoding pixels. This outcome says nothing about the integrity of the unread payload.
- **Versioning.** Raising a profile limit alone needs no format version change when the same fields, encoding and pixel layout retain their meaning. A change to representation or semantics requires a compatibility review under the format version policy. A matching version alone cannot guarantee that an older reader can edit a larger drawing.

## Initial validation profile

These inclusive limits apply to prototype reads and writes. One MiB is 1,048,576 bytes.

| Quantity | What to bound |
| --- | --- |
| Canvas and timing | Each axis is 1–256 px. There is no independent canvas area cap. Both adapters accept 1–60,000 ms. A representable 65,535 ms duration exceeds the profile. Never clamp, split or discard a Frame. |
| Structure | 0–64 Pixel Layers subject to the reference-only rule, 1–512 Frames and at most 4,096 logical Cels. JSON is at most 1 MiB, depth 16 and 100,000 tokens. Each decoded name is at most 1,024 UTF-8 bytes. Reject excess without truncation. |
| Encoded file `S` | At most 64 MiB including the header. Bound gzip by `G ≤ 64 MiB − 28 − J − P`. Count actual section bytes and stop at the first overrun. The discarded fixed 33 MiB gzip cap excluded a 62,947,407-byte noise example. |
| Inflated buffers `U = K × B` | Exactly `U` bytes, bounded by 64 MiB and `C`. Stop on the first surplus byte. Zero output still requires a valid member and trailer. |
| Logical grid `C = N × B` | At most 64 MiB across every Pixel Layer and Frame, including nulls and duplicates. At 256² RGBA8, four Pixel Layers × 64 Frames fill 64 MiB. A 65th Frame crosses the limit even if all Cels are null. Whole-grid edits can detach all shared buffers. |
| Reference PNG | At most 32 MiB encoded, 1–8,192 px per edge, 16,777,216 pixels and `R = 4 × naturalWidth × naturalHeight ≤ 64 MiB` decoded RGBA8. Use `R = 0` when absent. [Earth](../research/web-005-007.md#web-005) fits at 19,039,344 PNG bytes and 36,024,000 decoded bytes. Budget decoder scratch and ancillary expansion separately. |
| Peak working memory | For each operation take the maximum concurrent live bytes over its stages. Admit only if the existing workspace, operation and reserved room for saving fit the device budget. Reassess on import, export, edit and save. |

Bound parser and decoder work, table entries and byte comparisons, including collision-heavy buckets. Use a bounded worst-case comparison strategy or stop at a work limit. Never skip equality checks to meet a budget. Support cancellation between chunks.

Warn when an edit would cross a known export limit. Preserve local editing, ordinary saves and recovery for drawings already over the exchange profile. Check actual encoded size on export. Create a separate reduced copy only by explicit choice and preserve the original.

### Device admission and reservations

An operation inside the profile can still exceed available device resources. Set per-device admission criteria from measurements. The earlier 320 MiB dense estimate was planning arithmetic and has no role as a universal threshold. Account for both unique buffers and any materialized or detached grid.

Reserve before each allocation. Include input and output copies, JSON and lookup tables, codec scratch, PNG and render buffers, the unique pool, the restored grid, binding transfers and private staging. Charge both `U` and `C` if their allocations overlap in time. Count a genuinely shared allocation once and include a zero buffer if needed. Keep room for History, other tabs, pending writes and an entire workspace save. Account for retained WASM capacity and native allocator growth without double-counting live bytes.

Use checked wide sums, products, ranges and conversions throughout, including row strides, host indexes and WASM or UniFFI narrowing. Never allocate from an unchecked count. Check actual use during streaming, release reservations on every exit and stop before calling a decoder whose memory cannot be bounded. Browser memory visibility is incomplete. An OS kill cannot be recovered as a normal allocation error.

## Validation and application order

Shared Rust owns prototype validation, canonical mapping, codecs and reconstruction. Web and Apple adapters own bounded I/O, cancellation, local persistence and presentation. The same adapter boundary applies to future Android and Windows shells. Each shell keeps its local storage strategy. Bindings must preserve the same values and error families.

1. **Bound the input.** The shell obtains an immutable source or a bounded stream. Follow the [header checks](#prototype-framing-and-integrity) before interpreting metadata. Count actual bytes per section even when length is unknown. Never follow external paths or URLs.
2. **Preflight metadata.** Parse under limits. Rust checks dimensions, counts, the complete [canonical mapping](#canonical-representation) visible in JSON, `B`, `N`, `K`, `U`, `C` and reference dimensions before allocating pixels. Check unique UUIDs on each axis, active membership and a single bottom underlay if present. A nil Frame UUID can occur once anywhere. An active Reference Layer remains nonpaintable.
3. **Check values before conversion.** Apply the [field rules](#json-fields-for-shared-fixtures) and [profile](#initial-validation-profile). Recheck placement geometry after conversion. Report the exhausted counter as a profile excess. Never wrap it or infer it from Layer count.
4. **Reserve and check the optional PNG.** Require `P > 0` exactly when the Reference Layer exists. If present, read a bounded IHDR and verify dimensions and `R`. With or without a PNG, check peak headroom for the remaining operation before allocating pixels. Require any PNG to be a single still RGBA8 image with valid chunk boundaries and checksums, bounded ancillary data and exact termination after `P` bytes. Reject animation, extra images, expansion beyond bounds or truncation. Retain the original PNG bytes at natural resolution outside gzip.
5. **Stream gzip.** Confine input to `G` bytes, including a bounded header. Check each complete `B`-byte buffer against zero and all potentially equal prior values. Stop on early end or the first byte beyond `U`, even when `U = 0`. Demand end of member, CRC and ISIZE agreement, consumption of exactly `G` bytes and EOF at `S`. Reject a second member or trailing data. Never size from the trailer alone.
6. **Reconstruct privately.** Rust resolves every association by ID and rechecks lengths and relationships before returning a complete candidate or a typed failure. Preserve order, IDs, timing, active pointers, names, numbering, all pixels and reference placement. No session repair, Frame synthesis or partial result.
7. **Publish once.** The receiving shell stages a fresh local identity and all fallible tab and storage work privately. Recheck cancellation and target generation immediately before a transactional commit or no-fail handoff. Never overwrite the source or a namesake. [Workspace.openSnapshot](../../src/lib/canvas/editor-session/workspace.svelte.ts) ends outgoing interactions and marks the workspace dirty. Probing through it risks the [Playback interruption seen in WEB-006](../research/web-005-007.md#web-006).

**Writers** preflight the same profile from one immutable Document snapshot, budget the full scan and bound actual encoded output as lengths become known. Finalize the header and checksum privately. Publish only a complete file. Preserve pre-commit pixels during a Floating Selection. Omit selection, Playback, History and local settings. Warn when gallery material is excluded. Leave pending auto-saves scheduled.

**On failure, cancellation or a stale completion**, discard private state. Leave source bytes, existing Documents, open strokes, selection, History, Playback, tools, tab order, dirty flags, timestamps and durable records untouched by exchange. Never cancel, reschedule, flush or replace queued writes. Allow unrelated edits and saves to proceed. Never roll back newer user work.

## Error families and Korean guidance

Use stable categories with bounded field paths and safe limit details for diagnostics. Shells localize messages. Avoid showing raw payloads or filesystem paths. Report the first failing stage in input order and keep the original file untouched.

- **Malformed** covers impossible framing, integrity failures, broken JSON syntax, duplicate object keys, missing required fields, wrong types and payload length or codec failures. Keep a distinct header/JSON checksum reason.
- **Invalid Document** covers values outside their representation, invalid relationships and noncanonical mappings or buffer contents, even with correct checksums.
- **Profile exceeded** covers supported-format data beyond a fixed axis, timing, count, byte, work or host index limit. Check before narrowing or arithmetic overflow. Temporary lack of memory, quota or a failed handoff has a separate retryable category. Early refusal makes no claim about unread data.

| Family | Example guidance |
| --- | --- |
| Cancelled / stale | No alert or changes. Discard the pending candidate. |
| Read failure | 파일을 읽을 수 없습니다. 접근 권한을 확인하고 다시 시도하세요. |
| Wrong signature | 그림 파일 형식을 확인하고 편집용 그림 파일을 선택하세요. |
| Unsupported version or feature | 이 버전에서는 열 수 없는 그림입니다. 앱을 업데이트하거나 호환되는 버전으로 다시 저장하세요. |
| Malformed | 파일 일부가 손상되었습니다. 원본에서 다시 내보내거나 백업 파일을 선택하세요. |
| Invalid Document | 레이어와 프레임 정보가 올바르지 않습니다. 원본에서 다시 저장하세요. |
| Profile exceeded | 그림 파일의 허용 크기를 넘었습니다. 원본에서 프레임 수나 참고 이미지 크기를 줄여 다시 저장하세요. For dimensions or timing, show the actual value, supported range and need for a capable reader. |
| Temporary resource or handoff failure | 그림을 열 수 없습니다. 다른 작업을 저장하고 메모리나 저장 공간을 확보한 뒤 다시 시도하세요. |

## Shared fixture plan

When implementation is authorized, start with one versioned pack for shared Rust and the Web and Apple adapters before UI work. Use the same bytes and expected Document or error family in both shells. Pair byte fixtures with adapter scenarios for persistence, cancellation and commit failures. These cases specify expected outcomes for future verification. Start each mutation with a valid file. Unless testing integrity or framing, update lengths and checksums so the intended check is reached.

| Case | Expected result |
| --- | --- |
| Both directions | Run Web → Apple → Web and Apple → Web → Apple with the [WEB-002 examples](../../issues/WEB-002-artwork-preservation.md#acceptance-examples) and the shared-buffer example below. Import beside a namesake, edit, export and reopen on the sender. Compare every Cel by ID. For 씨앗 check hidden blue, no Marquee and counter 7 advancing to 8 on addition. For 깜박임 check B/A/C at 80/160/240 ms with nil A active on 빛, only that Cel changed, and the original PNG bytes, decoded pixels and rotated placement intact. |
| Layer naming provenance | Pair a manually entered name with the identical name generated in the source locale. Cover a numbered Pixel Layer and an automatic Reference Layer. Put the two Reference Layer variants in separate Documents to keep one underlay per Document. Run Web → Apple → Web and Apple → Web → Apple with different source and receiving locales. Switch languages, resave and reopen on both shells. The custom name stays verbatim with `automatic: null`. The displayed automatic name follows the active locale. Its Pixel Layer number or Reference Layer `true` marker survives each save and reopen. |
| Invalid Layer naming provenance | Recompute the checksum for each mutation. Report a missing `automatic` field as Malformed, even on a custom Layer. Report `automatic: true` on a Pixel Layer and a positive integer `automatic` value on a Reference Layer as Invalid Document because the value conflicts with the Layer kind. Both adapters must reject before publication and preserve the source and workspace. |
| Independent writes | In the [worked example](#worked-example), edit Upper/B and verify Lower/C and all other Cels, undo, redo and reopen. Repeat for one null and a duplicated Frame. Compare the prior snapshot and original file too. Force a hash collision between the two hidden RGB values and keep both. |
| Empty grid and reference-only | Round-trip an all-null grid with one empty-output member. Reject absent gzip, even one output byte, a stored zero or a missing null entry. Round-trip a reference-only Document with the active Reference Layer, Frames, PNG and empty member intact. An adapter lacking support reports unsupported capability and preserves the source. Reject an empty Layer stack. |
| Reference persistence | Round-trip Earth and the rotated WEB-002 underlay through actual local persistence in both shells. Compare PNG bytes before and after reopen to catch re-encoding, especially through the Apple binding. For a local non-PNG, verify oriented natural-resolution RGBA after one normalization and byte retention on later saves. Preserve the local source and report unsupported transforms without flattening. |
| Metadata integrity | With the original checksum, flip Upper/B from 1 to 0, change a same-length title or duration, move one byte of length from `G` to `P` within bounds, or flip a checksum bit. Expect a header/JSON checksum failure before parsing or pixel decode. Recompute it for a valid title change and accept the new title. |
| Canonical mapping | With the checksum recomputed, reject first index 1, skipped or unused indices, −1, 0.5, 2 when `K = 2`, a string or an omitted value. Reject a short row, duplicate Layer or Frame IDs, duplicate ID pair, reversed Frame IDs, a Reference Layer row, count mismatch and two identical stored buffers. |
| Stream boundaries | For nonempty output, reject valid members yielding `U − 1`, `U + 1` or one whole buffer extra, including when the extra output fits a profile. Reject truncated data, bad CRC or ISIZE, a second member and trailing input. Accept bounded high expansion. Check missing or orphan PNG, IHDR mismatch, broken chunks and ancillary expansion. |
| Compatibility and shape | Distinguish a wrong signature, old or unknown version, unknown field or Layer kind, escaped duplicate key, invalid UTF-8 and truncated section. Never retry as B1. |
| Value boundaries | Exercise each inclusive cap and both sides. Accept opacity 0/1 and durations 1/60,000. Reject fractional counts, duration 0, nonfinite values, opacity outside [0,1] before rounding, dangling active IDs, counter reuse, bad turns and zero scale. Report durations of 60,001 and 65,535 ms or an exhausted u32 counter as profile excess. |
| Canvas dimensions | Accept 1×1, 256², 256×1 and 1×256. Reject zero, negative and fractional axes as invalid. Report 257×1, 1×257 and 320×180 as exceeding the current profile despite their smaller areas. Repeat around each future axis and area cap. Round-trip newly supported sizes without resizing or pixel loss. |
| Arithmetic and intake | Reject wrapped lengths, overflowing products and values that would round into range before allocation. Test a stream with no declared source size, a short section and excess bytes after `S`. Check each encoded cap independently. |
| Independent byte limits | At 256² with four Pixel Layers, 64 Frames fit `C = 64 MiB` and a 65th fails with `C = 65 MiB` even at `U = 0`. Vary `K` with `N` fixed, then vary `N` with `K` fixed. The mixed example (`N = 240`, `K = 80`, `C = 60 MiB`, `U = 20 MiB`) fits both byte limits. Admit the 62,947,407-byte noise file when the remaining checks pass. Separately reject output beyond `U` and encoded length beyond `S`. |
| Peak and isolation | Fit all fixed limits, then withhold one byte of required working room. Expect a resource failure before allocation. Repeat with adequate room and succeed. Inject read, decode, binding, staging, storage and commit failures, cancellation and stale results during Playback and a pending save. Compare the full session and durable records with a control that never tried exchange. The original save must finish normally and a valid retry must publish once. |

## Before expanding canvas support

[WEB-013](../research/web-013.md) found that one 320×180 drawing paused the entire session in an older reader. A width-first resize could also save 320×256 along the way. Use these sizes as regression examples. Local recovery remains a shell responsibility.

- Open a mixed workspace in a reader with the smaller profile. Preserve the unsupported drawing and its position without rewriting it. Edit and save supported tabs, then reopen in a capable reader and verify order, original pixels and intended edits. For portable imports, verify that rejection leaves the source file, other tabs and pending saves intact.
- Apply both dimensions in one undoable resize. Verify undo, redo, auto-save and reopen without persisting an intermediate size. Check fit and pointer alignment on narrow portrait and landscape screens.
- On target devices, test current and proposed sizes. To assess the need for a separate area cap, compare shapes of equal area and vary area within the proposed axis limits. Measure [editing and playback](../research/web-013.md#editing) for single-Cel and whole-grid changes, then [History and saves](../research/web-013.md#history-and-saves) across tabs with references. Verify peak memory, responsiveness, undo/redo, failed saves, retries and exit recovery against reviewed budgets. The [desktop trials](../research/web-013.md#policy-review) establish no safe device ceiling.
- Evaluate C128, a 128 MiB logical-grid experiment, at current axes with shared Cels, protected undo and incremental saves. Then test larger canvases end to end. Tiling or linked editing changes the representation or meaning and requires a separate compatibility decision.

## Before product approval

1. After separate authorization, coordinate shared Rust work with Apple and verify the shared fixture pack against Rust and both adapters. Require identical associations, independent edits and error families, rejection of silent corruption and unchanged live state and scheduled saves on failed paths. Verify bounds and cancellation with malformed and collision-heavy inputs.
2. Set per-device time and memory criteria before comparing B2 with the B1 control under equivalent integrity checks and restore strategy. Measure real I/O and bindings, repeated open/save, whole-grid edits and failures across tabs with references. Include empty, repeated, all-distinct and noisy workloads. Verify recovery on browsers and native devices and require bidirectional exchange before product approval.
3. Keep Web 1.3 open until validation and failure isolation pass. Share versioned examples and errors before Apple A09/A10. Web 1.4 owns export and 1.5 fresh-copy import. Web 1.6 after 1.5 and A10 verifies bidirectional exchange at the product entry points.
