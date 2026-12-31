---
title: Design validation before opening a portable Document
status: needs-info
created: 2026-12-27
track: web
---

## Web 1.3 — design review

Web reserves SHARED-003 as the sole allocator for this Web-led contract affecting both Web and Apple. SHARED-002 was the last allocation across known refs, worktrees and the shared log. Apple has no active item. This draft depends on [SHARED-002](SHARED-002-document-exchange.md) and [WEB-005](WEB-005-json-roundtrip.md).

## Review requested

The [local comparisons](../docs/notes/document-validation-draft.en.md#why-try-b2-first) motivate testing B2 first under the [proposed ADR amendment](../docs/decisions/single-document-exchange.en.md#status). Retain B1 as a control and alternative. Review the [header and JSON checksum](../docs/notes/document-validation-draft.en.md#candidate-framing-and-integrity), [canonical mapping](../docs/notes/document-validation-draft.en.md#b2-cel-mapping), PNG handling, naming counter exhaustion and error categories. Resolve [65,535 ms Frames and Reference-only Documents](../docs/notes/document-validation-draft.en.md#unresolved-compatibility) without silent repair.

Evaluate [encoded file, inflated buffer, logical grid and peak memory limits](../docs/notes/document-validation-draft.en.md#proposed-limits-for-review) separately. The 32 and 64 MiB comparisons and 320 MiB estimate remain provisional.

Larger canvases are a follow-up development goal. Review [dimension representation and reader support](../docs/notes/document-validation-draft.en.md#canvas-dimensions-and-reader-support) separately from format versioning. Keep 256 px per axis as the current product ceiling. Use [WEB-013](../docs/research/web-013.md) to check that older readers distinguish unsupported sizes from corruption and preserve originals, other tabs and pending saves. The [expansion checks](../docs/notes/document-validation-draft.en.md#before-expanding-canvas-support) leave the next size and timing open.

Use the [acceptance cases](../docs/notes/document-validation-draft.en.md#acceptance-cases-for-later-implementation) with [WEB-002](WEB-002-artwork-preservation.md) and check the Earth reference against proposed limits. Verify independent edits after sharing and reject corrupted mappings without touching the source, workspace or pending auto-save. Share agreed rules and versioned examples with Apple before A09/A10. Bidirectional exchange remains Web 1.6 after 1.5 and A10.

## Status

Design review pending. No product schema, implementation, tests or versioned fixtures have been delivered. Review the [conditions for adoption](../docs/notes/document-validation-draft.en.md#before-adopting-b2) when authorized. Implementation requires separate approval. Keep 1.3 open until validation and failure isolation have been implemented and verified.
