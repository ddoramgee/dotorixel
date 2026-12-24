---
title: Web auto-save quota warning and retry
status: done
created: 2026-12-24
---

## Problem Statement

A full IndexedDB quota leaves edits pending with only a console error.

## Solution

Keep a single localized warning visible until the affected changes reach storage.
Offer a retry using the session's existing flush.

## User Stories

1. As an artist, I want to know which action keeps my unsaved changes safe.
2. As an artist, I want to retry after freeing space without changing my artwork.
3. As a screen reader user, I want one alert across repeated failures.

## Implementation Decisions

Observe actual save attempts, including overlapping exit writes. Preserve the
debounce, stroke batching and pending edits described in 010, 304 and 306.

## Testing Decisions

Exercise the editor in isolated Chromium and the AutoSave public interface.
Check repeated failures, unrelated writes, recovery and pixel restoration.

## Out of Scope

Apple, storage migrations and changes to explicit document retention.

## Results

| File | Description |
|------|-------------|
| `auto-save.ts`, `session.ts` | Report failure and recovery through the session. Track overlapping saves by submission order and affected document. |
| `+page.svelte`, `messages/{en,ja,ko}.json` | Show one persistent alert with a retry button and guidance to keep the tab open. |
| `auto-save.test.ts`, `autosave-quota.test.ts` | Cover overlapping exit saves, missing documents, empty flushes, repeated failures and pixel recovery. |

### Key Decisions

- Only a QuotaExceededError DOMException triggers capacity advice. Other failures get a generic unsaved-changes warning.
- Retry uses the same pending changes as the next automatic save. A workspace-only save cannot acknowledge a failed document write.

### Notes

Chromium's per-origin quota override at one byte produced a real IndexedDB
transaction failure on a stroke. Before the fix the error only appeared in
the console. After two failures, lifting the override and retrying stored one
opaque black pixel and restored it on reload. The separate generic failure
test injects an UnknownError whose message mentions QuotaExceededError.

### Follow-up — top banner (B)

The auto-save alert occupies a full row below the document tabs in both
editor layouts. The canvas resizes with that row, keeping the artwork and
controls accessible. Reference image errors retain their dismissible toasts.
The retry control stays disabled while the session flush is pending.

Chromium checks at 390 × 844 and 1440 × 900 verify the banner position,
44 px minimum button height, drawing at the clicked point while the alert is
visible, and restoration of the canvas bounds after recovery. At 320 px the
Korean, English and Japanese messages wrap without clipping.

### Follow-up — discarding an unsaved document

On `0f2ab76`, Chromium's one-byte origin quota rejected a stroke in a new
second tab. The user chose Delete and IndexedDB committed the deletion.
After the quota was restored, the first tab stored a pixel, but its successful
save and a further retry both left the warning visible. Closing the second
tab had cleared its pending edits while leaving its failed document ID
waiting for a write that could never happen.

The session now retires that ID only when explicit deletion commits. It also
removes the ID from pending save attempts so a late rejection cannot put
it back. A missing tab, cancellation or rejected deletion cannot acknowledge
a failed document. The workspace and other failed documents still require
their own recovery. Chromium covers cancellation and deletion with the real
quota override. Session tests simulate deletion failure and delayed writes.

### Follow-up — recovery when Delete fails

In isolated Chromium on `e78be2e`, aborting only the document deletion
transaction closed the dialog and tab, lost the reference window, and left
no way to cancel or retry. This happened both after a normal auto-save and
after a stroke hit a one-byte origin quota. In the latter case the warning
persisted even after space was restored and the remaining work was saved.

The close dialog now waits for the requested operation, blocks duplicate
actions and shows localized recovery guidance on failure. A successful
discard closes the tab and removes its references before queued saves read
the workspace. A rejected discard keeps the tab available for editing and
saving. Saved Works deletion and the auto-save banner are unchanged.

Chromium tests exercise cancellation, editing, reload, named save, and
deletion retry. Holding the deletion completion event reproduced an exit
save rewriting the deleted pixels and reference. The exit save now waits
for the discard result. Session tests also cover an exit during a rejected
discard and an outstanding failure on the remaining document.

## Discard during page exit

Waiting for a discard result before submitting another tab's pending undo
lost that undo on reload or browser tab close. A committed delete could also
leave a missing document in the tab order. Restoration then opened a blank
workspace whose first automatic save could delete the surviving work.

Submit pending edits of the other tabs immediately before the discard, in
a separate transaction so aborting either write leaves the other viable.
Commit the remaining workspace and deletion together. If quota prevents the
workspace put, retry only the deletion to let the user free space. Restoration
skips missing or unreadable tabs, keeping the surviving order and active
document where possible. Cleanup considers only tabs known to this session.
A failed restore can still leave unlisted document bodies in storage.

Repeated the production Chromium experiment with two painted works and a
pending undo. Losses fell from 63/140 to 0/140 across immediate exit with and
without IndexedDB instrumentation, cancellation, observed success and abort,
and a 450 ms hold on success or abort notification. Separate disk-backed
profiles went from 9/18 to 0/18. The restored canvas and IndexedDB still
matched after four seconds in all 158 runs. These counts include controlled
faults and do not estimate how often users encounter the race.

Separate checks removed one document, damaged its frame list, and damaged
the shared workspace state. The remaining bodies survived automatic saves.
With a one-byte Chromium origin quota, the workspace put aborted, the
delete-only retry succeeded, and the other work's warning remained until
retry saved its pending pixels after the limit was lifted.
