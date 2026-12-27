---
title: Measure fast stroke fidelity in the Web editor
status: done
created: 2026-12-27
track: web
---

## Investigation

Before 1.3, follow [WEB-010](WEB-010-editor-composite.md) with an isolated comparison of representative moves, ordered coalesced samples and animation-frame batches. Keep SHARED-003 paused and the product unchanged.

## Acceptance criteria

Separate browser input loss, application omissions, cell differences and rendering errors. Include fast and fixed inputs, fallback, cancellation, history and timing across both render paths. Preserve raw evidence, limitations and reproduction steps.

## Results

[Measurements and limits](../docs/research/web-009-011.md#web-011) · [Local archive and reproduction](../docs/research/web-009-011.md#local-archive)

Prefer processing each available sample immediately in order. Representative moves diverged on 23 of 24 continuous trials. Both ordered methods matched all 24 trials each. Queuing across events reduced paints but increased latency. No product change.
