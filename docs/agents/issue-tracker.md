# Issue tracker: Local Markdown

Issues and PRDs for this repo live as local markdown files. GitHub Issues are not used.

## Directory layout

- `issues/NNN-slug.md` — individual issue file. `NNN` is a zero-padded 3-digit sequence (`001`, `002`, …); `slug` is a kebab-case one-line summary.
- [Track selection](../../tasks/progress.md) — resolve Web or Apple first.
- Web uses `tasks/todo.md` and `tasks/progress-web.md`.
- Apple uses `tasks/todo-apple.md` and `tasks/progress-apple.md`.
- `tasks/done.md` — shared completion log.

## Issue file format

Each issue file starts with YAML front-matter.

```yaml
---
title: <issue title>
status: <triage label>   # one of the labels in docs/agents/triage-labels.md
created: YYYY-MM-DD
---
```

The body typically contains `## Problem Statement`, `## Solution`, and `## Commits` sections, but may be adjusted freely depending on the issue type.

## When a skill says "publish to the issue tracker"

1. Resolve the owning track. Keep all existing IDs. For new numbers above 307, Web takes even numbers and Apple takes odd numbers. Shared items use the designated owner's sequence. Plan IDs (1.1, A01) are not issue numbers.
2. Check existing issue prefixes on the assigned branch, main, other known worktrees, outstanding reservations and the completion log. Starting above 307, pick the next unused number in the owner's sequence above its highest allocation. For example, independent first allocations are 308 and 309. One active writer per track. Coordinate with any outstanding same-track assignment before allocating. Never reuse an ID.
3. Create `issues/NNN-slug.md` immediately. Include the owner as `track: web` or `track: apple` in new front matter. Allocate each child separately. Preserve parent links. Check for duplicate numeric prefixes before integration.
4. Link the issue under the existing plan item in the owning queue, keeping its plan ID. New work without a plan item goes in the owning backlog. Update only that track's progress when selected.

## When a skill says "fetch the relevant ticket"

The user will normally pass a file path or an issue number directly. Use the `Read` tool to load the file. If only a number is given, match the `issues/<NNN>-*.md` pattern.

## Comments / progress notes

Append a `## Notes` or `## Comments` section at the bottom of the issue file in chronological order. On task completion, the `/task-done` skill accumulates results and key decisions into the issue file.
