# Issue tracker: Local Markdown

Issues and PRDs for this repo live as local markdown files. GitHub Issues are not used.

## Directory layout

New files use `issues/<ID>-<slug>.md` with a kebab-case summary. Each uppercase prefix has an independent sequence starting at `001`, padded to at least three digits. Keep all existing numeric IDs through 307, filenames and links unchanged.

| Scope | Example filename | Owning track |
| --- | --- | --- |
| Web implementation | `WEB-001-autosave.md` | Web |
| Native implementation | `APPLE-001-pencil-support.md` | Apple |
| Shared Rust core, portable formats, common design or cross-platform verification | `SHARED-001-project-format.md` | Choose Web or Apple before allocation |

`SHARED` describes scope. There are still two execution tracks. For a common specification with separate implementations, link the Web and Apple children to the shared parent by full ID. Give a separate exchange check its own shared ID when tracked independently. Plan IDs such as `1.1` and `A01` stay unchanged.

- [Track selection](../../tasks/progress.md) — resolve Web or Apple first.
- Web uses `tasks/todo.md` and `tasks/progress-web.md`.
- Apple uses `tasks/todo-apple.md` and `tasks/progress-apple.md`.
- `tasks/done.md` — shared completion log.

## Issue file format

Each new issue records its single owner in YAML front matter, including shared issues.

```yaml
---
title: <issue title>
status: <triage label>   # one of the labels in docs/agents/triage-labels.md
created: YYYY-MM-DD
track: web   # web or apple
---
```

The body typically contains `## Problem Statement`, `## Solution`, and `## Commits` sections, but may be adjusted freely depending on the issue type.

## When a skill says "publish to the issue tracker"

1. Choose the scope and owner for each issue, including each child. Keep one active writer per track. Hand off work owned by the other track to that owner.
2. For `SHARED`, agree on one allocator across both tracks before issuing IDs. Share each reservation with both tracks before another allocation, even across unmerged worktrees. If reservations cannot be confirmed, pause shared allocation.
3. Check the assigned branch, main, known worktrees, outstanding reservations and completion log. Increment the highest allocation for that prefix only. Never reuse an ID. Create the file immediately and check for duplicate full IDs before integration, even when slugs differ.
4. Link the issue under the existing plan item or in the owning backlog. Use full IDs in parent fields, dependencies, progress and completion records. Only the owner updates its queue and progress. Link the same shared issue from the other track as a dependency when needed.

## When a skill says "fetch the relevant ticket"

Read the supplied path or match the exact full ID, e.g. `issues/WEB-001-*.md`. A bare number only selects a legacy file such as `issues/001-*.md`. Never infer a prefix from the active track or match by suffix. If the match is missing or ambiguous, request the full ID or path.

## Comments / progress notes

Append a `## Notes` or `## Comments` section at the bottom of the issue file in chronological order. On task completion, the `/task-done` skill accumulates results and key decisions into the issue file.
