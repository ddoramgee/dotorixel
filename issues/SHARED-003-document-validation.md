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
