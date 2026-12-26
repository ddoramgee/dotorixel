# Development tracks

Choose one track per session. Follow an explicit assignment or an unambiguous track branch. Ask when unclear. Read that row's progress and queue before choosing work. This page is the entry point and has no mutable task slot.

| Track | Progress | Queue | Responsibility |
| --- | --- | --- | --- |
| Web | [Web progress](progress-web.md) | [Ordered plan](todo.md#ordered-plan) | New capabilities and coordination of portable formats |
| Apple | [Apple progress](progress-apple.md) | [Apple plan](todo-apple.md) | iPadOS and macOS, web parity and native needs including Apple Pencil |

## Start and resume

- One active item per track, one writer per item. Separate conversations, branches and Git worktrees for concurrent work, including planning. Check active assignments, local worktrees and existing branches before creating a branch. Use a web/ or apple/ component in new task branch names. Reuse the assigned worktree on resume. Never switch the other session's checkout.
- Read the assigned branch's progress first. Unmerged work may be invisible on main. Record the plan ID, issue or investigation, branch and next action in Currently Working On. On interruption record the stopping point, dependency and resume condition under Paused or blocked before switching. Preserve that record across unrelated completions.
- When starting from a different machine, check the handoff and latest available shared refs. Local unpushed changes cannot be inferred from main. Confirm ownership if the same track may already be active.
- Keep plan IDs on parent entries. Link each issue under its owning queue using the [allocation rules](../docs/agents/issue-tracker.md). Resolve dependencies against completed issues or verified commits. Select only ready work and respect manual checks. Do not auto-start the following task on completion.

## Coordination and completion

- Use a single `SHARED-` ID per common deliverable and coordinate reservations across both tracks under the [allocation rules](../docs/agents/issue-tracker.md). Assign one owner before changing shared Rust, binding contracts, portable schemas, common fixtures or the same Pencil source. Record owner, affected track, example and dependency in the owning issue. The other track can continue independent work. Coordinate format changes before committing either shell to a conflicting interpretation.
- Web owns 1.1–1.5 and the project format. Share versioned examples, error behavior and acceptance criteria. Apple owns native readers and writers. Web records 1.6 after 1.5 and A10, and 3.5 after 3.4 and A14. Apple supplies validation results. Only these checks establish cross-platform exchange. A delayed check blocks work that needs its result, not independent UI.
- Use separate track issues for separate implementations. Link dependencies across queues by ID and evidence. For a new capability record Apple applicability and expected behavior in the Web issue. Route follow-ups to the Apple owner. Apple-only work needs no web counterpart. Neither session edits the other track's queue or progress.
- Before integration compare with latest main. Keep each track in its own table in the [completion log](done.md), both platforms' facts in [platform status](../docs/platform-status.md), and independent issues. Use the recorded plan ID in completed rows to resolve dependencies after queue removal. Reconcile concurrent edits explicitly. Check unique full issue IDs, outstanding dependencies and both progress files after integration. Verify affected targets independently. Web E2E does not verify Swift or device behavior.
