---
description: Start a task. Read progress.md, select the next task, and transition to working state.
user_invocable: true
model: opus
effort: high
---

# /task-start

Follow these steps in order when starting a task.

## Steps

1. Read `tasks/progress.md`. Resolve the explicit assignment or track branch before selecting an item. Ask if ambiguous, even when one queue has only one option. Web uses `tasks/progress-web.md` and `tasks/todo.md`. Apple uses `tasks/progress-apple.md` and `tasks/todo-apple.md`. Check paused items, dependencies, branch and worktree ownership. During parallel work isolate the assigned checkout before any edits, including PRDs. Use `docs/agents/issue-tracker.md` for allocation and lookup. Keep the full issue ID. For shared issues, resolve the owner from `track`.
   - Apply selection only to ready items and sub-issues in this track. An explicit user choice from the track queue can override Next Up. Preserve interrupted work and its resume condition. For manual work such as 255, coordinate the human check and record actual evidence. Do not send it to TDD.
   - For investigation-only work such as Web 1.1, record the issue and plan ID, perform only the requested comparison and document the result. Skip implementation paths. For every path retain the ID, branch and next action in the selected progress file.

2. **Check "Currently Working On"**: If not "None":
   - **In-progress PRD**: If the current item is a PRD (has a `[PRD]` link), look up its ready, same-track sub-issues in the selected queue and present those as the task selection options. Apply the same selection logic as Step 3 (2+ → ask, 1 → start directly, 0 → route an unsplit PRD to Path B, otherwise report blockers or verify completion and stop). Then skip to Step 4.
   - **Other task**: Notify the user that a previous task is still in progress and ask whether to continue it or start a new one.

3. **Select task from "Next Up"**:
   - Before presenting options, look up each candidate in the selected queue and determine its state using the Step 4 classification. Annotate each option's description with that state so the user can see what selecting it leads to:
     - Investigation or manual check → describe the evidence required instead of classifying as implementation
     - Links to an issue file → `issue: <ID>-<slug>.md (ready to implement)`
     - Item or its parent has a `[PRD]`/`[RFC]` link but no sub-issues → `PRD: <ID>-<slug>.md — needs sub-issues (/to-tickets)`
     - Plain text, no links → `no issue yet — starts at /to-spec`
     - Design task → `design (.pen) — starts at /ui-design`
   - 2 or more items → ask the user to choose, using a question tool when available.
   - 1 item → start that task directly.
   - No items → check whether a recorded blocker cleared. Offer ready work from the selected queue or report remaining blockers and stop.

4. **Classify the selected item** by checking its entry in the selected queue:
   - **Investigation or manual check**: Apply Step 1 to the selected item, creating a tracking issue if missing. Stop after recording evidence or the pending human action. Do not fall through to Paths A–D.
   - **Design task**: The item has a "Design:" prefix or "(.pen)" marker. → Go to **Path D**.
   - **Sub-issue**: The item links to an issue file (e.g., `[003 — ...](../issues/003-*.md)`). → Go to **Path C**.
   - **PRD exists, no sub-issues**: The item or its parent has a `[PRD]` link, but no indented sub-issue items exist below it yet. → Go to **Path B**.
   - **No PRD**: The item is plain text with no PRD link and no issue file link. → Go to **Path A**.

---

## Path A — No PRD

The item needs a PRD before implementation can begin.

5. Invoke the `/to-spec` skill for this item.

6. After the PRD is created, update "Currently Working On" in the selected progress file to the PRD title with a link (e.g., `Export UI — format selector and filename input ([PRD](../issues/033-export-ui-web.md))`).

Stop after the PRD is created.

## Path B — PRD exists, needs sub-issues

The item has a PRD but hasn't been broken into implementable sub-issues yet.

5. Invoke the `/to-tickets` skill for this item.

6. Ensure "Currently Working On" in the selected progress file is set to the PRD title with a link. If already set, leave unchanged.

Stop after issues are created.

## Path C — Sub-issue (implementation)

5. **Check the assigned branch**: Reuse the assigned work branch or create a new track branch from the agreed main baseline.
   - **Exception — .pen-only tasks**: Outside concurrent work, if the task only modifies `.pen` files (Design/Sync tasks), skip branch creation and work directly on `main`.

6. Update "Currently Working On" in the selected progress file:
   - If the task has a `parent` PRD (check issue frontmatter): set to the parent PRD title with a link (e.g., `Tab system — multi-image workflow ([PRD](../issues/002-tab-system.md))`). If already set to this PRD, leave unchanged.
   - Otherwise: set to the selected task title.

7. **Begin TDD**: Invoke the `/tdd` skill to start implementation.

## Path D — Design task

The item is a UI design task that produces `.pen` file(s).

5. Update "Currently Working On" in the selected progress file to the design task title.

6. **Begin UI design**: Invoke the `/ui-design` skill.
