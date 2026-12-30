---
title: Measure 320×180 Web editing and session durability
status: done
created: 2026-12-28
track: web
---

## Investigation before Web 1.3

Compare 256² and 320×180 on isolated builds for [SHARED-003](SHARED-003-document-validation.md). Check rendering independently and exercise long editing, persistence and resize in the full editor. No product changes, exchange implementation or Apple verification. Web owns the evidence and any later handoff to Apple.

## Findings

2026-12-28 — [Session checks](../docs/research/canvas320-codex/README.md) and [independent rendering](../docs/research/canvas320-claude/README.md) support same-build editing. Older readers paused mixed workspaces. Check atomic resize, viewport rounding and playback before changing limits.

[Cel sharing](../docs/research/history-cow/README.md) and [independent measurements](../docs/research/history-cow-claude/README.md) reduced single-cel peak WASM by about 98%. Editing all 96 cels still exceeded 2 GiB.

2026-12-29 — [Tab budgets](../docs/research/history-budget/README.md), [reference sharing](../docs/research/reference-sharing/README.md) and [single-edit overflow](../docs/research/history-overflow/README.md) exposed trade-offs between retained depth and recovery. [Workspace measurements](../docs/research/workspace-memory/README.md) and [save comparisons](../docs/research/save-memory/README.md) also show costs outside history. The [failed import investigation](../docs/research/reference-redo/README.md) predates the [WEB-014 fix](WEB-014-reference-redo.md) in [#408](https://github.com/ddoramgee/dotorixel/pull/408).

## Handoff

[Research index and independent proposals](../docs/research/web-013.md) · [Remaining checks](../tasks/todo.md#canvas-memory-and-size-limits). Investigation complete. Keep 256 px per axis. SHARED-003 policy review and implementation require separate authorization. Coordinate shared Rust changes with Apple and verify native memory pressure, duplicate isolation, reference lifetime, undo and durable saves separately.
