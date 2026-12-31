---
title: Decide the single-Document exchange format and core responsibilities
status: done
created: 2026-12-27
track: web
---

## Web 1.2 decision

Web reserves SHARED-002 as sole allocator and owner for this decision. It affects Web and Apple. Both tracks share this issue and the Web entry in the completion log. The only prior allocation across the checkout, local main, known refs and completion log was SHARED-001. No concurrent Apple item or separate worktree was recorded.

## Dependencies and handoff

- [WEB-002](WEB-002-artwork-preservation.md) supplies preservation criteria. [WEB-005](WEB-005-json-roundtrip.md) through `90d71a6` supplies the comparison and cost evidence.
- Use 씨앗 to check independent hidden pixels, no imported Marquee and the next number 7. Use 깜박임 to check all six Cels, B → A → C at 80/160/240 ms, nil-UUID A active on 빛 and a rotated PNG underlay. Both shells must preserve these associations through editing and a second save.
- Web 1.3 still needs the validation contract. The experimental W005 files cannot serve as stable product fixtures. Apple A09 depends on versioned examples and agreed validation rules, and A10 also depends on A09 and the 1.3 contract. Web 1.6 remains the exchange check after 1.5 and A10. This decision does not close those items.

## Problem statement

Choose a portable representation for one editable still or animation and divide responsibility between the shared core and shells.

## Acceptance criteria

Retrospective summary of the Web 1.2 plan and decision evidence.

- Evaluate the Web-only WEB-005 prototype against the WEB-002 preservation criteria for both examples. Identify what belongs to the Document and what stays local.
- Compare preservation, file bytes, restoration and full-save costs across the WEB-005 candidates. Explain trade-offs and limits of the evidence.
- Record the representation and ownership of validation, reconstruction, file access and local persistence in an ADR. Identify the remaining validation and interoperability work.

## Results

| File | Description |
| --- | --- |
| [Single-Document exchange ADR](../docs/decisions/single-document-exchange.en.md) | Accepted JSON metadata, one gzip stream for all Cel RGBA bytes and a separate optional PNG inside one file. Rust owns Document validation and faithful reconstruction. Shells own file access, UI, sessions and auto-save. |

This closes the Web 1.2 decision only. WEB-005 exercised restore, edit and resave in the Web prototype. Bidirectional Web and Apple file exchange for both examples remains unverified and is deferred to Web 1.6 after Web 1.5 and Apple A10. No schema version, extension, compression implementation owner or local storage change was selected.

## Notes

2026-12-31 · The [proposed ADR amendment](../docs/decisions/single-document-exchange.en.md#status) keeps the three parts and ownership intact. [SHARED-003](SHARED-003-document-validation.md) will evaluate B2 first, mapping each Cel by ID to `null` or an index into the distinct buffers in one gzip stream. B1 remains the dense control and alternative. The [adoption checks](../docs/notes/document-validation-draft.en.md#before-adopting-b2) remain open.
