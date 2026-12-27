---
title: Design validation before opening a portable Document
status: needs-info
created: 2026-12-27
track: web
---

## Web 1.3 — design review

Web reserves SHARED-003 as the sole allocator for this Web-led contract affecting both Web and Apple. SHARED-002 was the last allocation across known refs, worktrees and the shared log. Apple has no active item. This draft depends on [SHARED-002](SHARED-002-document-exchange.md) and [WEB-005](WEB-005-json-roundtrip.md).

## Review requested

See the [validation design draft](../docs/notes/document-validation-draft.en.md). Review the proposed file identity and layout, forward compatibility, Cel mapping, image profile, count and memory budgets, naming counter exhaustion and error guidance. These are proposals, including the numbers. W005 remains experimental.

Use [WEB-002](WEB-002-artwork-preservation.md) for 씨앗 and 깜박임, and check that Earth fits while invalid opacity, missing Frame references or truncated streams fail without touching the current workspace or auto-save. Apple A09/A10 will need agreed validation rules and versioned examples. No Apple implementation or verification is claimed.

## Status

Design review pending. No product schema, implementation, tests or versioned fixtures have been delivered. Resume on a new Web branch from current main after policy review and authorization for implementation. Keep 1.3 open until validation and failure isolation have been implemented and verified.
