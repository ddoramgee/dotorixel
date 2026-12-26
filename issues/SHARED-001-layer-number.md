---
title: Advance the document counter past an assigned pixel layer number
status: done
created: 2026-12-27
track: web
---

## Problem Statement

WEB-003 depends on this shared Rust and WASM change. With next number 3 and
a literal レイヤー 3, choosing 4 must leave 5 available after deletion and restore.
Issue 086 requires the document counter to survive deletion.

## Acceptance criteria

- Accept the shell's assigned number without locale logic. Preserve the existing
  add_layer entry point and include the new counter in the same history edit.
- Reject backward and overflowing assignments without changing the document.
- Web owns this contract. Apple may reuse the Rust method independently for
  APPLE-001. The Apple binding remains unchanged.

## Results

| File | Description |
| --- | --- |
| `crates/core/src/document.rs` | Validate the assigned number before insertion and store its successor in the document. Existing unnumbered operations saturate at the counter limit. |
| `wasm/src/lib.rs` | Expose the operation and check JavaScript numbers before integer conversion. Verify undo and redo restore the counter with the stack. |
| `src/lib/wasm/wasm-document.test.ts` | Verify rejection of fractional, non-finite, backward and overflowing inputs in the built WASM module. |

`cargo test -p dotorixel-core -p dotorixel-wasm` passed 539 core and 44 WASM
crate tests. `bun run test src/lib/wasm/wasm-document.test.ts` passed 5 tests.
No Apple binding changes or Apple runtime verification.
