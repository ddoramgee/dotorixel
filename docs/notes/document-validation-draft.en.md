# Opening an untrusted drawing file — Web 1.3 review draft

**Paused for policy review, 2026-12-27.** Reassess the proposed limits and failure boundary against [large canvas and rendering observations](../research/web-005-007.md#web-006) before resuming. [SHARED-003](../../issues/SHARED-003-document-validation.md) is design work only. No implementation, approved wire version or production fixtures exist. All identifiers, field names, compatibility rules, numeric policies and messages proposed below remain open.

[SHARED-002](../decisions/single-document-exchange.en.md) fixes the scope. One editable Document carries JSON metadata, all Cel RGBA in one gzip stream and an optional separate PNG without recompression. Rust validates Document data and restores order, identities and references. Web and Apple own access, UI, local identity, sessions and auto-save. This exchange path imposes no full-file recompression on auto-save.

## Existing constraints observed in source

| Evidence | Implication |
| --- | --- |
| [PixelCanvas](../../crates/core/src/canvas.rs) permits 1–256 per axis. [Document::from_grid](../../crates/core/src/document.rs) checks nonempty axes, duplicate IDs, active IDs, Cel coverage and dimensions. It also normalizes the Reference Layer stack. | Reject malformed source relationships before normalization or insertion into maps that could overwrite duplicates. Require at least one Pixel Layer. |
| [Core duration setter](../../crates/core/src/document.rs) trusts a u32. [WASM](../../wasm/src/lib.rs) and [Apple binding](../../apple/src/lib.rs) constrain edits to 1–60,000 ms. Apple checks finite opacity in [0,1]. WASM builder passes f32 opacity through to [Layer](../../crates/core/src/layer.rs). [Placement](../../crates/core/src/reference_placement.rs) requires finite position and positive finite scale and normalizes quarter turns. | Check raw numbers before rounding, narrowing, clamping or modulo. Reject invalid exchange data even if session recovery could repair it. |
| [Web file validation](../../src/lib/reference-images/import-validator.ts) and [Apple image importer](../../apple/Dotorixel/Reference/ReferenceImageImporter.swift) cap external reference files at 10 MiB. Apple also caps decoded RGBA at 64 MiB, including its [persistence binding](../../apple/src/lib.rs). [Web decode](../../src/lib/reference-images/decode-reference-blob.ts) creates a bitmap and canvas before RGBA readback. | External image limits do not define embedded PNG policy. Compressed size alone cannot budget decoding. |
| [Rust PNG helper](../../crates/core/src/export.rs) expects RGBA8 and checks decoded byte count using wide arithmetic before allocating the output. It reads PNG information first. | This alone cannot establish bounds for all decoder scratch space or preceding metadata. No shared exchange limits on counts, total bytes or working memory were found in the reviewed paths. |

## Candidate framing and compatibility

Propose a fixed 24-byte prefix followed by contiguous JSON, optional PNG and gzip, in that order. This keeps the experimental payload order and eliminates arbitrary file offsets. All multibyte header integers are unsigned little-endian. The byte positions below are zero-based and inclusive.

| Bytes | Proposed meaning |
| --- | --- |
| 0–7 | ASCII `DOTORIXL` as an eight-byte Document signature. Reject `W005`, plain JSON and guessed types. |
| 8–9, 10–11 | Major 1 and minor 0, respectively. Read the signature and version before interpreting later bytes. |
| 12–15, 16–19, 20–23 | JSON, PNG and gzip byte lengths respectively. Zero PNG means absent. Other sections must be nonempty. |

Require exactly `24 + J + P + G` bytes using checked additions and checked conversion to the host index type. No padding, gaps, aliases, suffixes or other members. With a bounded 32-bit file size, lengths avoid 64-bit offsets crossing JavaScript's exact integer range. A section directory would ease adding new sections but requires validating more ranges. File extension and MIME hints do not authorize parsing. Consider a recognizable extension such as `.dotorixel` for discovery or defer naming to the export UI.

Propose strict UTF-8 JSON with one object, unique keys after escape decoding, required fields and exact types. Reject duplicate IDs before indexing, invalid Unicode, nonintegral counts, lossy conversions and nonfinite numbers. Preserve raw numeric tokens until range checks complete. Plain JSON.parse alone loses duplicate keys and some numeric distinctions.

- Candidate metadata carries title, automatic naming origin and numbers, width, height, ordered Layer records bottom first, ordered Frame records with IDs and durations, active IDs and next Layer number. Include Layer kind, ID, name, visibility and opacity. The optional bottom Reference Layer carries natural dimensions and placement. Exclude local and transient data per [WEB-002](../../issues/WEB-002-artwork-preservation.md).
- Use one ordered list of Frame IDs per Pixel Layer to associate successive fixed-length Cels with Frames. Require exactly the Frame axis in order. Traverse Pixel Layers bottom first, then their Cels, each top-left row-major straight RGBA8. Cel index `i` occupies `[i × B, (i + 1) × B)` in inflated bytes, with `B = width × height × 4`. No stored Cel offsets. An implicit grid would save metadata but make mistaken ID associations harder to detect. This is a candidate replacement for the experiment's two offset spaces.
- Recommend accepting only exact 1.0 and known fields initially. Reject unknown major, minor, fields or variants as unsupported before applying anything. Reject missing required fields as malformed. Strict reading avoids silently deleting unknown content on resave. An alternative is a dedicated optional extensions object preserved verbatim under bounded size with a required-feature list. This improves forward compatibility but needs round-trip and ownership rules. Never infer compatibility from the extension or downgrade silently.

## Canvas dimensions and reader support

Supporting larger canvases is a follow-up development goal. The product currently supports **1–256 px on each axis**. Keep that range in the initial reader and writer profile. Leave the next size and release date open.

- **Format.** Define width and height as exact positive integers with a documented representation wide enough for growth. Choose the wire range during review, independently of today's product limit. Reject zero, negative, fractional or out-of-representation dimensions as invalid Document data. Never round, wrap, clamp or resize to fit.
- **Reader profile.** Check each axis against the reader's supported range before narrowing to a core or binding type. For a known format, report a representable dimension beyond that range as **Profile exceeded**. Show the dimensions and supported range and suggest opening the original in a reader that supports that size. Stop before decoding pixels. This outcome says nothing about the integrity of the unread payload.
- **Versioning.** Raising a profile limit alone needs no format version change when the same fields, encoding and pixel layout retain their meaning. A change to representation or semantics requires a compatibility review under the format version policy. A matching version alone cannot guarantee that an older reader can edit a larger drawing.

For supported axes, use checked wide arithmetic for area, row stride, bytes per Cel, grid size, total inflated bytes, byte ranges and peak reservations. Check sums and products before use and verify host index and binding conversions before allocation. Reject overflow without attempting allocation. Check aggregate Cel bytes and any embedded PNG against their own limits even when both axes fit. Assess available working memory separately for each operation, including room to save the workspace.

## Proposed limits for review

All maxima are inclusive. One MiB is 1,048,576 bytes. Checks are cumulative. Passing an individual maximum gives no guarantee of admission. These are candidate policies for portable files only. Writers should preflight the same profile so a file they produce can be reopened.

| Candidate | Basis, trade-off and alternative |
| --- | --- |
| Document canvas, 1–256 px per axis in the current profile | The axis limits imply a maximum of 256 × 256 = 65,536 pixels. Whether to add a separate canvas area limit remains open pending measurements and review before expansion. |
| File 64 MiB, JSON 1 MiB, depth 16, 100,000 tokens, 1,024 UTF-8 bytes per name | Room for both measured workloads and thousands of ID references while bounding parser work. Count tokens and lengths while parsing. A 256 KiB manifest or shorter names lower allocation but risk excluding large grids or existing titles. Do not truncate. |
| 1–64 Pixel Layers, 1–512 Frames, at most 4,096 Cels, zero or one Reference Layer | Separate caps limit tiny-image metadata, iteration and duplicate checks. At 12 fps, 512 Frames allow about 43 seconds. The grid cap permits 8 × 512 or 64 × 64. Doubling counts helps long loops but requires profiling construction and timeline cost. |
| Gzip input 33 MiB, inflated Cels 32 MiB exactly bounded by the grid | Allows overhead for poorly compressible input and more than twice Aurora's 14.0625 MiB. At 256², only 128 Cels fit. A 16 MiB limit still fits Aurora but halves that capacity. Avoid a hard expansion ratio alone. Bounce expands 3,959 bytes to 1,572,864, about 397×. |
| PNG 32 MiB encoded, each edge 1–8,192, at most 16,777,216 pixels and 64 MiB decoded | [Earth](../research/web-005-007.md#web-005) starts as a 6,511,067-byte JPEG but needs 19,039,344 PNG bytes and 36,024,000 RGBA bytes. A 10 MiB embedded limit would lose this case. Apple's decoded ceiling informs the pixel cap. Edge limits also constrain extreme aspect ratios. A 64 MiB compressed allowance helps noisy images but competes with Cel and total budgets. |
| Combined admission estimate 320 MiB per import with one import in flight | Propose `2 × file bytes + 4 × inflated Cel bytes + 6 × decoded PNG bytes + 32 MiB` for input copies, staging/core copies, image decode/render copies and parser/scratch allowance. An alternative 256 MiB profile rejects Earth by this estimate. Raising to 384 MiB needs device evidence. |

The coefficients are provisional planning reserves, not a proven RSS bound. The [Chromium trial](../research/web-005-007.md#web-005) saw a maximum renderer increase of 204.4 MiB for Earth and an absolute peak of 310.2 MiB. The formula estimates about 279 MiB **additional** for that input, and about 99 MiB for [Aurora](../research/web-005-007.md#web-005) using its saved file length. Aurora's save RSS is not a restore measurement. A 50 MiB file with 32 MiB of Cels and 32 MiB of decoded PNG would require 452 MiB by this rule, so reject it even if individual caps pass.

Also require bounded live allocations, accounting for old workspace, parser objects, decoder scratch, binding copies and staging before publication. Reserve against available device headroom separately. If a decoder cannot enforce a bound, change the path or fail safely before using it. Release reservations on every exit. Browser memory visibility is incomplete. A process-wide safe ceiling cannot be derived from one desktop renderer, and an OS kill cannot be handled as an ordinary recoverable error. Profile mobile, multiple open tabs and repeated failures before approving a budget.

## Validation and application order

1. **Shell intake.** Snapshot an immutable input or bounded stream. Respect cancellation, check actual bytes even when reported length is missing or changes, and read only a bounded prefix first. Reject unsupported identity/version, oversize sections and mismatched file length before buffering payloads.
2. **Bounded metadata.** Parse with the limits above, without loading links or external paths. Check the schema, then pass losslessly represented values to Rust. Validate before WASM or UniFFI narrowing. Codec location remains open. Both adapters must preserve failures.
3. **Rust preflight.** Check dimensions, counts and all products with checked wide arithmetic, including `N = pixelLayers × frames`, `C = N × B`, PNG rows and total reservation. Reject overflow before allocation. Check UUID identity within each axis, exact Cel/Frame correspondence, active membership, valid kinds and singleton underlay first with no Cels. Allow a nil Frame UUID anywhere once. An active Reference Layer remains nonpaintable. Validate durations as integers 1–60,000 ms, both opacity kinds finite in [0,1], scale positive and finite, position finite, clockwise rotation an integer 0–3. Recheck representability and derived geometry after conversion. Require valid naming provenance, positive assigned numbers and a positive u32 counter beyond live automatic layer numbers. For review, reject an exhausted u32 counter so the next automatic addition can advance it. Alternatively allow opening but disable automatic additions at exhaustion. Never wrap or infer from layer count.
4. **Payload checks.** Match PNG presence to the Reference Layer. Inspect bounded IHDR before image allocation. Require matching natural dimensions and a single still RGBA8 PNG, valid chunk boundaries and checksums, bounded auxiliary data and exact termination. Reject animation, extra images, oversized ancillary expansion and truncated or trailing bytes. A broader PNG profile needs explicit color and alpha conversion rules. Verify a single gzip member with bounded header, successful termination, CRC and size checks, no concatenation or trailing bytes. Stream into at most C bytes and reject the first excess output or early end. Never size from the gzip trailer alone. Charge time and memory during decoding and allow cancellation between chunks.
5. **Detached reconstruction.** Rust builds a complete candidate from validated inputs. Check every buffer length and relationship again at construction. Preserve declared IDs, order, timing, active pointers, hidden and transparent Cels, names, numbering and reference placement. Return either a complete candidate or a typed error. No local session fallback, frame synthesis or silent repairs.
6. **Single application boundary.** Validation returns an isolated candidate only. A future import prepares a fresh local identity and all fallible tab/storage work privately, checks cancellation and target generation again, then publishes once. Stage persistent writes transactionally or defer them until a no-fail handoff. Never overwrite a namesake. [Workspace.openSnapshot](../../src/lib/canvas/editor-session/workspace.svelte.ts) stops outgoing Playback before building and marks the workspace dirty, so it cannot be used to probe untrusted files. No tab activation, history, tools, selection, playback, dirty notifications, save scheduling, queue flush, timestamp or storage writes on rejection. Drop private data and stale completions. Independent edits and pending saves must continue normally. Do not roll back newer user work.

## Proposed error families and Korean guidance

Use stable categories with bounded field paths and safe limit details for diagnostics. Shells localize messages. Avoid showing raw payloads or filesystem paths. Report the first failing stage and keep the original file untouched.

| Family | Example guidance |
| --- | --- |
| Cancelled / stale | No alert or changes. Discard the pending candidate. |
| Read failure | 파일을 읽을 수 없습니다. 접근 권한을 확인하고 다시 시도하세요. |
| Wrong signature | 그림 파일 형식을 확인하고 편집용 그림 파일을 선택하세요. |
| Unsupported version or feature | 이 버전에서는 열 수 없는 그림입니다. 앱을 업데이트하거나 호환되는 버전으로 다시 저장하세요. |
| Malformed container, gzip or PNG | 파일 일부가 손상되었습니다. 원본에서 다시 내보내거나 백업 파일을 선택하세요. |
| Invalid Document | 레이어와 프레임 정보가 올바르지 않습니다. 원본에서 다시 저장하세요. |
| Profile exceeded | 그림 파일의 허용 크기를 넘었습니다. 원본에서 프레임 수나 참고 이미지 크기를 줄여 다시 저장하세요. For canvas dimensions, use the reader guidance above instead. Show the failed limit and actual value when safe. Prefer distinct profile and resource errors so users can tell whether retrying can help. A single generic message is simpler to translate but obscures that difference. |
| Temporary resource or handoff failure | 그림을 열 수 없습니다. 다른 작업을 저장하고 메모리나 저장 공간을 확보한 뒤 다시 시도하세요. |

## Acceptance cases for later implementation

These are proposed cases, not executed tests. Preserve the actual failure category and compare the receiving workspace with an equivalent control that never attempted import.

| Case | Expected result |
| --- | --- |
| 씨앗 and 깜박임 from WEB-002 | Hidden blue survives, counter 7 advances to 8 after addition. Restore B/A/C at 80/160/240 ms with nil A active on 빛. Editing only that Cel leaves the other five intact. PNG placement and decoded pixels survive. |
| Boundary matrix | Exercise each inclusive cap, one below and one above with other constraints satisfied where possible. Accept 1×1 and 256×256, opacity 0/1 and durations 1/60,000. Reject negative or fractional counts and durations 0/60,001. At 256² test 128 versus 129 Cels. Exercise the combined budget even when individual caps pass. |
| Canvas dimensions | With one Cel, reject 0×1, 1×0, negative and fractional axes as invalid. Accept 256×1 and 1×256. For the same format, report 257×1, 1×257 and 320×180 as exceeding the current profile even though each has fewer pixels than 256². Repeat at and just beyond each future axis limit. If a separate area cap is adopted, test its boundary with both axes in range. Round-trip newly supported sizes through export and import without changing dimensions or pixels. |
| Arithmetic | Exercise a raw integer that would round or wrap into range, overflowing products and sums, and a byte range too large for the host index. Fail before allocating pixel buffers. |
| Compatibility and shape | Reject W005, unknown versions or fields, duplicate escaped keys, invalid UTF-8, truncated sections, length wraparound, gaps, surplus bytes and unsupported layer kinds. |
| Numeric and identity faults | Reject opacity −0.01 or 1.01, a value above 1 rounding to f32 1, exponent overflow and nonfinite adapter inputs on either Layer kind. Reject duplicate or dangling IDs, missing/extra Cel, wrong Frame order, missing active pointers, counter reuse, bad rotation and zero scale. |
| Resource and codec faults | Accept bounded high-ratio Bounce. Reject C−1 or C+1 bytes, corrupt CRC, second member, PNG header mismatch, oversized dimensions, decompression beyond budget, missing or orphan PNG, and oversized metadata before costly allocation. |
| Failure isolation | Inject read, allocation, decode, binding, staging and commit failures, cancellation and stale completion while another edit or auto-save is pending. Compare pixels, pointers, History, tab order, Playback, workspace settings, dirty state, pending writes and durable records. A later save of the original must still succeed. |

## Before expanding canvas support

[WEB-013](../research/web-013.md) found that one 320×180 drawing paused the entire session in an older reader. A width-first resize could also save 320×256 along the way. Use these sizes as regression examples. Local recovery remains a shell responsibility.

- Open a mixed workspace in a reader with the smaller profile. Preserve the unsupported drawing and its position without rewriting it. Edit and save supported tabs, then reopen in a capable reader and verify order, original pixels and intended edits. For portable imports, verify that rejection leaves the source file, other tabs and pending saves intact.
- Apply both dimensions in one undoable resize. Verify undo, redo, auto-save and reopen without persisting an intermediate size. Check fit and pointer alignment on narrow portrait and landscape screens.
- On target devices, test current and proposed sizes. To assess the need for a separate area cap, compare shapes of equal area and vary area within the proposed axis limits. Measure [editing and playback](../research/web-013.md#editing) for single-Cel and whole-grid changes, then [History and saves](../research/web-013.md#history-and-saves) across tabs with references. Verify peak memory, responsiveness, undo/redo, failed saves, retries and exit recovery against reviewed budgets. The [desktop trials](../research/web-013.md#policy-review) establish no safe device ceiling.

## Decisions and follow-up

Review the signature, version policy, extension, strict unknown-field behavior, explicit versus implicit Cel mapping, PNG profile, admission limits, memory model and error guidance. Alternatives and costs above are proposals for review. Keep codec placement and safe allocation strategy open pending implementation evidence.

After approval, specify versioned valid and invalid fixtures and error expectations, then implement bounded decoding, Rust validation and detached reconstruction, binding parity and failure-isolation tests under separate authorization. Web export and fresh-copy import remain 1.4 and 1.5. Native adoption and 1.6 exchange verification remain separate. No product compatibility claim follows from the experimental files.
