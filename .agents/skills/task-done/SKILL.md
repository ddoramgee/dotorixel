---
description: Complete the current task. Update issue file, done.md, todo.md, progress.md, platform-status.md, and commit.
user_invocable: true
# model: sonnet  # blocked by anthropics/claude-code#34912
# effort: medium
---

# /task-done

When a task item is completed, follow these steps in order, then create a git commit. This ensures implementation code and task updates are included in the same commit.

## Steps

Read `tasks/progress.md` and identify the owning issue and track from the assignment and branch. Ask if unclear. Use `tasks/progress-web.md` with `tasks/todo.md` for Web and `tasks/progress-apple.md` with `tasks/todo-apple.md` for Apple. Leave the routing page and the other track's files intact. Confirm acceptance evidence before closing manual or cross-platform work.

### 1. Update the issue file

Resolve the full ID via `docs/agents/issue-tracker.md`. For shared work, verify the owning `track` before updating records.

**a) Set status to done**: Update the frontmatter `status: open` → `status: done`.

**b) Append Results**: Add a `## Results` section using the following format:

```text
## Results

| File | Description |
|------|-------------|
| `file/path` | description |

### Key Decisions
- Which option was chosen and why

### Notes
- Exceptions, caveats, or anything that may affect follow-up work
```

- "Results" is required. "Key Decisions" and "Notes" are only included when applicable.

**c) Check parent PRD completion**: If the issue has a `parent` field in its frontmatter, check whether all sibling sub-issues (other issue files with the same `parent`) now have `status: done`. Only the parent owner closes it after all children and required acceptance checks are verified. If another track owns it, provide the completion evidence to that owner.

### 2. Update done.md

Add a row immediately under the Web or Apple table header in `tasks/done.md` for the owning track. Preserve the other table and earlier completions. Include the plan ID and link to the issue file. Use the full issue ID as the `#` column:

```text
| SHARED-001 | [Plan ID — Task Title](../issues/SHARED-001-project-format.md) | YYYY-MM-DD |
```

### 3. Update todo.md

Remove only the completed item from the owning queue. Preserve parent plan IDs until every required child and acceptance check is done. Keep outstanding cross-track checks open.

### 4. Update progress.md

Update only the selected progress file. Keep its links and any unrelated paused work.

- Currently Working On: retain the parent and remaining children if an active PRD continues. Otherwise set to None.
- Last Completed: replace with the issue link and a short verified outcome.
- Paused or blocked: save incomplete IDs, missing evidence, branch and resume conditions. Recheck dependencies after integration.
- Next Up: list the next ready item with its plan ID. Prefer ready children of the current PRD. Web follows the first ready ordered step and revisits delayed exchange checks when available. Apple follows the selection rules in its plan, including native priorities and device availability. If no item is ready, explain the blocker outside Next Up and ask for direction. Never refill from the other queue.
- Check shared log entries, full issue IDs and platform notes against the integration base. Preserve concurrent entries and recheck both tracks after merge.

### 5. Update platform-status.md

`docs/platform-status.md` is a **cross-platform matrix**, not a changelog. The Notes column answers "what's the most important cross-platform caveat or user-facing behavior for this row?" — nothing more.

If the completed task added or changed any feature implementation, update `docs/platform-status.md`:

- Add new rows for newly implemented features.
- Update status markers (⬜ → 🔧 → ✅) for features that progressed.
- Update the Notes column **by overwriting, not appending**. Per-issue change recaps do not accumulate here.
- Only track features where at least one of Core / Web / Apple has an implementation.

**Notes column rules**:

- Aim for ≤ 200 characters per cell. Prefer one phrase or one short sentence.
- Keep: platform-difference callouts ("Apple: core ready, UI disabled"), algorithm name ("BFS, 4-connectivity"), user-facing behavior caveats ("skips transparent pixels"), key constants ("1–256px, 18 Pebble colors").
- Strip: function/method/file/type names, per-issue tags (`(#087)`), implementation step-by-step, internal struct fields, WASM/binding-glue detail.
- If a detail is structurally significant (e.g., "Document is single source of truth on Web"), state it as an invariant — not as a recap of which issue established it. The issue file carries the history.

### 6. Git commit

**Guard**: Check the branch before committing. On main stop unless a standalone exception below applies.
- During concurrent work stay on the assigned branch, including design and planning. Remote publication requires user authorization.
- **Exception — standalone .pen-only tasks outside concurrent work**: If the task only modified `.pen` files (Design/Sync tasks), committing on `main` is allowed. No PR is needed.
- **Exception — standalone planning-only tasks outside concurrent work**: For documentation-only work covered by the AGENTS.md non-code exception, committing on `main` is allowed. No PR is needed.

Commit changes and task updates together.
