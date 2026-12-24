---
title: Web grid and onion skin preserve saved work order
status: done
created: 2026-12-24
---

## Problem Statement

Both web toggles marked the document dirty even though the workspace stores
the flags per tab. As in [292](292-apple-animation-persistence.md), changing a
viewing aid should preserve the saved work's modification time.

## Results

| File | Change |
|------|--------|
| `tab-viewport.svelte.ts`, `tab-state.svelte.ts` | Use the center guide workspace path for both toggles and document the notification contract. |
| `tab-viewport.svelte.test.ts`, `tab-state.svelte.test.ts` | Check workspace notifications and absence of document notifications. |
| `session.test.ts` | Check each flag across session restore, saved order and timestamps, and a brush edit with both flags changed. |

### Verification

In Chromium, save two works at distinct times and reopen the older two-frame
work. Flush by opening Saved Works, dismiss it and wait past the debounce.
For each toggle independently, observe IndexedDB transaction completion,
read both records, reload, then close the tab to include it in Saved Works.

| Toggle alone | Document puts before → after | Workspace puts before → after | Restored state |
|---|---|---|---|
| Grid | 1 → 0 | 1 → 1 | Off |
| Onion skin | 1 → 0 | 1 → 1 | On |

On `3075868` each toggle advanced the older work's `updatedAt` and moved
it to first place. Both session regression cases failed. After the fix both
timestamps and the newer-first order held. A pending painted frame duplication
or toggling during a pencil stroke still saved the edited work once, advanced
its timestamp and restored the new content on reload.

### Scope

Zoom and pan keep their existing behavior. The Apple grid task remains open.
