# Exchange one editable Document with JSON, gzipped Cels and a separate PNG

## Status

Accepted (2026-12-27) · Web 1.2 · [SHARED-002](../../issues/SHARED-002-document-exchange.md)

This decision establishes the file composition and division of responsibility. A versioned byte-level specification and production readers and writers are still pending.

**First validation prototype decided (2027-01-02) · Web 1.3 · [SHARED-003](../../issues/SHARED-003-document-validation.md).** The three-part file and ownership decision below remains the accepted Web 1.2 record. Use [experimental B2 0.2](../notes/document-validation-draft.en.md#prototype-framing-and-integrity). JSON maps each Cel by Layer and Frame ID to `null` for all-zero bytes or an index into the distinct nonzero RGBA8 buffers in one gzip member. Check the header and original JSON together before parsing. Keep B1, which streams every Cel in order, solely as the benchmark control. Preserve independent edits by restoring a separate buffer per Cel or sharing immutable buffers and detaching the target Cel before any write to shared data, including writes to all-zero Cels.

For this prototype, shared Rust owns the codecs, validation and faithful reconstruction. Shells own bounded file I/O, admission on the current device, cancellation, local persistence and atomic publication. The [prototype profile](../notes/document-validation-draft.en.md#initial-validation-profile) and [shared fixture plan](../notes/document-validation-draft.en.md#shared-fixture-plan) cover reference-only Documents, PNG retention, resource limits and failure isolation. Web 1.3 stays open through implementation and verification. Product format approval and release are separate milestones.

## Context

A user needs to resume editing one still or animation on another device, including hidden pixels, empty Cels and a tracing underlay. [WEB-002](../../issues/WEB-002-artwork-preservation.md) defines what must survive. [WEB-005](../../issues/WEB-005-json-roundtrip.md) measured file size, opening and saving. The two shells have different file APIs and local storage, but both edit the same [Document model](../../CONTEXT.md).

## Decision

Use one self-contained file per editable Document. It contains three logical parts.

| Part | Contents |
| --- | --- |
| JSON metadata for the Document | Title and automatic title number when applicable, dimensions, active Layer and Frame IDs, next layer number and Cel associations by Pixel Layer and Frame ID. |
| JSON metadata for ordered Layers | Stable ID, kind, name, automatic-name provenance and number when applicable, visibility, opacity and any Reference Layer placement. |
| JSON metadata for ordered Frames | Stable ID and duration in milliseconds only. |
| One gzip stream | All Pixel Layer Cels as lossless raw RGBA pixels. Preserve every Layer × Frame association, including hidden Layers and fully transparent Cels. The compressed data excludes the JSON and the reference image. |
| Optional PNG | The singleton Reference Layer source at natural resolution, stored separately in the same file. Carry the PNG bytes unchanged without applying gzip to them. Preserve its position, scale and rotation across all Frames. |

The [Reference Layer decision](reference-layer-excluded-from-export.en.md) still applies. An editable file carries the underlay so tracing can resume. Pixel outputs and thumbnails exclude it. Gallery images and Reference Window layout remain local. Web 1.4 must surface the omission when gallery material exists.

Carry pre-commit pixels during a Floating Selection. Open without a Marquee. Exclude transient previews, Playback, History, tools, viewport, panel state and local storage identity. Preserve user-entered names verbatim and allow automatic names to display in the receiving locale.

### Ownership

- **Shared Rust core** validates Document data and invariants and reconstructs the Document with the stored order, identities, references and edit targets. One authority avoids divergent rules for reordered Frames, missing Cels and active pointers. A Frame's position cannot substitute for its ID.
- **Web and Apple shells** own file access, UI, local identity, local sessions and auto-save. They present failures and install a restored Document only after successful validation. Import creates a fresh local item even when the title matches an existing one.
- **Exchange and auto-save have separate requirements.** Neither shell has to recompress the exchange file on every edit. This decision leaves local persistence strategies and existing session recovery unchanged.

## Considered alternatives and evidence

The [four-way Chromium trial](../research/web-005-007.md#web-005) used identical files for each control across runs. Times below are medians from local file read to an editable WASM-backed tab.

- **Inline JSON with Base64** is easy to inspect. Skyline took 1,399,118 bytes versus 217,788 for the chosen layout. Adding the 3,000×3,002 photo produced 26,785,131 bytes versus 19,257,388.
- **Gzip over the entire JSON** has a simple outer wrapper. With the photo it needed 19,365,550 bytes and 300.9 ms to open versus 185.8 ms for the chosen layout. Highest observed renderer RSS was 411.2 versus 310.2 MiB. Keeping the PNG separate avoids inflating a large Base64 representation.
- **Uncompressed binary ranges** allow direct Cel access and opened fastest. Compressing only the Cels saved 79.25% on Skyline and 4.14% with the photo, adding about 2 ms to each opening. We accept that cost to keep one exchange representation across workloads.
- **Separate shell reconstruction** would duplicate the Cel grid and identity checks. The [reordered Frame regression](../../issues/WEB-001-restore-frame-identity.md) shows why the original nil-UUID Frame must retain its identity when reordered into second position.

## Consequences

Changing one Cel requires recompressing the full pixel stream. The [one-pixel animation save trial](../research/web-005-007.md#web-005) measured 99.06% smaller files on Bounce and 60.88% smaller files on Aurora relative to raw binary. Median time from edit to prepared bytes rose from 2.4 to 5.8 ms and from 10.1 to 144.8 ms respectively. This trade-off is acceptable for explicit exchange. It gives no basis for requiring the same operation on each auto-save.

The trials used trusted fixtures, one desktop headless Chromium environment and 12 retained trials per condition. Renderer RSS sampling can miss short peaks and excludes other processes. These measurements establish neither device budgets nor durable writes, hostile input handling or Apple interoperability.

### Validation boundary for Web 1.3

These are requirements for the next step. No product validation is implemented by this ADR.

1. Before unbounded allocation or decoding, check format identity and supported version, metadata and payload bounds, arithmetic overflow and resource limits. Distinguish file ranges from positions in inflated pixels. Bound gzip expansion by the expected Cel data and validate stream integrity and exact output length. Bound PNG decoding and reconcile the source dimensions and reference metadata.
2. Before applying data, Rust must enforce valid dimensions, finite opacity in [0, 1], valid timing and placement, unique identities within each axis, valid active references, the layer counter and a complete Cel grid with correct buffer sizes. Reject missing, duplicate or extra associations. Preserve order and IDs when constructing the candidate.
3. On failure, leave the current Document, workspace and auto-save state unchanged. Report a failure instead of silently dropping a reference, substituting a Frame or partially installing a Document. Agree on versioned examples and error behavior before native adoption.

### Open details

`W005` identifies the Web 1.2 experiment only. The [SHARED-003 contract](../notes/document-validation-draft.en.md) specifies the experimental framing, encoding, limits and error families for the next prototype. The product identifier, version scheme, extension, final profile and binding API remain open. Project bundles are outside this decision. Bidirectional verification remains at Web 1.6 after Web 1.5 and Apple A10.
