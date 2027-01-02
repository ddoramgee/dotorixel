---
title: Measure 320×180 Web editing and session durability
status: done
created: 2026-12-28
track: web
---

## Investigation before Web 1.3

Compare 256² and 320×180 on isolated builds for [SHARED-003](SHARED-003-document-validation.md). Check rendering independently and exercise long editing, persistence and resize in the full editor. No product changes, exchange implementation or Apple verification. Web owns the evidence and any later handoff to Apple.

## Findings

2026-12-28 — [Editing and playback](../docs/research/web-013.md#editing) worked at both sizes in the experimental build. Older readers paused mixed workspaces. Cel sharing reduced single-cel peak WASM by about 98%. Editing all 96 cels still exceeded 2 GiB.

2026-12-29 — [History and save comparisons](../docs/research/web-013.md#history-and-saves) showed how reference sharing affects undo depth and how multiple works affect peak memory. The archived import traces predate the [WEB-014 fix](WEB-014-reference-redo.md) in [#408](https://github.com/ddoramgee/dotorixel/pull/408).

## Handoff

[Independent proposals](../docs/research/web-013.md#policy-review) · [Archive and recovery](../docs/research/web-013.md#archive) · [Remaining checks](../tasks/todo.md#canvas-memory-and-size-limits). Investigation complete. Keep 256 px per axis. The [SHARED-003 prototype decision](SHARED-003-document-validation.md) is recorded and implementation requires separate authorization. Coordinate shared Rust changes with Apple and verify native memory pressure, duplicate isolation, reference lifetime, undo and durable saves separately.
