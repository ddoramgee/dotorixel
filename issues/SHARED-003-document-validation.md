---
title: Design validation before opening a portable Document
status: needs-triage
created: 2026-12-27
track: web
---

## Web 1.3 — design review

Web owns this shared contract for Web and Apple. It builds on the accepted [SHARED-002 decision](SHARED-002-document-exchange.md) and [WEB-005 comparison](WEB-005-json-roundtrip.md).

## Decision for the first validation prototype

The 2027-01-02 review at main `0d3be05` selects experimental B2 0.2 for the first validation prototype. B1 is the benchmark control. The [ADR](../docs/decisions/single-document-exchange.en.md#status) preserves the single-Document file and ownership decision from Web 1.2. The [header and JSON checksum](../docs/notes/document-validation-draft.en.md#prototype-framing-and-integrity) detects accidental changes before parsing. The [canonical Cel mapping](../docs/notes/document-validation-draft.en.md#canonical-representation) preserves transparent RGB and independent edits. Accept [reference-only Documents](../docs/notes/document-validation-draft.en.md#reference-only-documents-and-png-preservation) and preserve compliant original PNG bytes.

Apply the [initial profile](../docs/notes/document-validation-draft.en.md#initial-validation-profile) to reads and writes, including 1–256 px per axis, 1–60,000 ms and separate checks for encoded file, inflated buffers and logical grid. Report 65,535 ms as profile excess. Determine [device admission](../docs/notes/document-validation-draft.en.md#device-admission-and-reservations) separately. Use [WEB-013](../docs/research/web-013.md) for [expansion checks](../docs/notes/document-validation-draft.en.md#before-expanding-canvas-support). Larger canvases remain a follow-up goal.

## Acceptance and handoff

Start with the [shared fixture plan](../docs/notes/document-validation-draft.en.md#shared-fixture-plan), including [WEB-002](WEB-002-artwork-preservation.md) and Earth. Require the same Document and error outcomes in Web and Apple, independent first edits, PNG byte retention through local persistence and unchanged source, workspace and scheduled saves on failure, cancellation or stale completion. Share versioned examples and errors with Apple before A09/A10. Bidirectional product exchange remains Web 1.6 after 1.5 and A10.

## Status

Design review recorded on `ddoramgee/web/shared003-contract`. Web prepared the [versioned B2 0.2 fixture pack](../fixtures/document-exchange/b2-0.2/README.md) on `ddoramgee/web/shared003-fixtures` with pinned bytes, Document and error oracles, and an independent reader for fixture checks. The same pack is ready for Rust, Web and Apple adapter verification after implementation authorization. Keep [Web 1.3](../tasks/todo.md#1-portable-artwork-files-milestone-4) open until validation and failure isolation have been implemented and verified. The [product approval checks](../docs/notes/document-validation-draft.en.md#before-product-approval) and release remain pending.

## Rust prototype (2027-01-02)

Web owns the shared Rust reader on `ddoramgee/web/shared003-rust`, based on origin/main `5cd8598`. The input is an immutable B2 0.2 byte slice. The reader returns an editable Document with ordered naming provenance and original PNG bytes, or a typed error carrying its validation stage. Each Cel receives its own editable buffer. Header and metadata checks precede pixel allocations. Working-memory admission covers the borrowed input and concurrent allocations. Adapters supply remaining headroom after reserving for the running workspace and future saves.

The reader counts JSON punctuation, strings, numbers and literals as individual tokens. The prototype uses a 1 MiB cumulative compressed-ancillary expansion budget by default, up to 100,000 PNG chunks, a 64 KiB gzip header limit and a 64 MiB comparison-work budget for equal Cel fingerprints. The ancillary and comparison budgets can be lowered in tests. Device-specific budgets remain pending.

The independent fixture verifier reproduced and checked all 180 pinned files. Rust checked the 21 checked-in samples by default and matched all 180 full-corpus cases against the unchanged manifest. All 43 Documents matched their ordered metadata, full Cel grid and applicable per-Cel and reference hashes. The 137 rejections matched family and reason: 57 Invalid Document, 48 Malformed, 24 Profile exceeded, 5 Unsupported version or feature and 3 Wrong signature. An initial Rust diagnostic for `non-object-layer` reported `missing-field` in the correct family. The reader now reports the pinned `wrong-type` reason.

Use the [fixture preparation instructions](../fixtures/document-exchange/b2-0.2/README.md) to generate and independently verify the full corpus. In the preparation shell the command uses `$work/corpus`. In a new shell set `B2_FIXTURE_CORPUS` to the generated corpus directory.

```sh
cargo test --workspace
B2_FIXTURE_CORPUS="${B2_FIXTURE_CORPUS:-${work:?Set B2_FIXTURE_CORPUS to the generated corpus directory}/corpus}" \
  cargo test --release -p dotorixel-core --test document_exchange -- --include-ignored
```

Separate Rust probes cover cancellation before return, retryable memory budgets, cumulative PNG ancillary expansion, collisions and comparison-work refusal, and independent first edits to reused and empty Cels. The Apple queue puts native import in A10 after 1.3. The available Apple progress, worktrees and Orca assignments showed no overlapping implementation. Direct Apple confirmation of the fixture version and expected results remains pending. Keep Web 1.3 open through adapter cancellation, publication and failure isolation, binding parity and native persistence verification. Web 1.6 tracks bidirectional exchange after Web 1.5 and Apple A10.
