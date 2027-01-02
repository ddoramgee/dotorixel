---
title: Abort session saves on reference encoding failure
status: done
created: 2027-01-02
track: apple
parent: SHARED-003
---

A10 prerequisite following [APPLE-004](APPLE-004-reference-persistence.md). Protect new and existing records, workspace and retries across a failed reference encoding. Preserve selective saves and intentional removal.

## Results

| File | Description |
| --- | --- |
| [SessionPersistence.swift](../apple/Dotorixel/Persistence/SessionPersistence.swift) | Prepare each selected write before mutating the shared SwiftData context. A missing reference maps to nil. An encoder error escapes save. |
| [B2PersistenceTests.swift](../apple/DotorixelTests/B2PersistenceTests.swift) | Replace the APPLE-004 diagnostic with isolated disk assertions, including dirty tracking through the real AutoSave path. |

### Key decisions

Use the existing insertion and dirty-ID rules. A missing record must be written even for a workspace-only save. Skip encoding clean existing documents. Hold the selected tabs, fetched records and encoded references until preparation succeeds. This keeps each encoding to one call per write and keeps the context clean on encoder failure. All prepared PNGs coexist until application. The existing AutoSave catch restores dirty IDs and retries on a later flush. No new timer or error UI.

### Evidence

Baseline eaca30c on ddoramgee/apple/shared003-png. The test-only APPLE-004 bridge supplies blink from the real B2Reader. Truncate the 3×2 source to 23 RGBA bytes in a snapshot. The invalid snapshot is artificial. The encoder, session store, on-disk reads and retry are real.

- Red on macOS before the fix. Both insert and update returned successfully. The new document and workspace appeared on disk. A later failing tab let an earlier changed document and a new tab through, lost the prior PNG, changed layers, timestamps and workspace, and left incorrect document contents after a workspace-only save. The regression reported 20 failed expectations.
- Green after the fix. Both saves throw AppleError. A new store remains empty. For a populated store, a fresh container sees identical document IDs, names, layers including Cel pixels, modification times, reference PNG, tab order, active index, viewports and shared state. Reuse of the same actor shows no extra tab. A subsequent workspace-only save with a malformed clean reference succeeds and preserves the original rows.
- A separate AutoSave flush keeps the failed edit pending and the prior reference intact. A second flush without another dirty mark writes the corrected source. Intentional removal then reopens with no reference and unchanged pixel layers. Ordinary insertion without a reference remains valid.

### Reproduction

Use the **entire [APPLE-004 reproduction block](APPLE-004-reference-persistence.md#reproduction)** from the repository root on this revision after preparing the bindings and verified corpus link as described there. It includes the APPLE-005 regressions. Do not run a separate macOS test command after the block exits, since cleanup restores the default project.

1. The block generates the macOS scheme with Earth and a fresh host home. Before running tests it verifies the built test plan’s `CFFIXED_USER_HOME` and compares the bundled Earth with the verified fixture. All macOS runs use that build, including the two separate persistence processes. The five iOS-only snapshot sources remain excluded.
2. Only after macOS finishes does the block regenerate the project with Earth and without the home override. It runs the related suites including SaveFlow on a newly created iPad simulator.
3. On both destinations check for passing `earth()`, `encodingFailureRejectsNewAndExistingWrites()` and `autoSaveRetriesEncodingThenPersistsIntentionalRemoval()`. A skipped Earth test does not verify the large reference.

In the original Xcode 27.2 run on arm64 macOS 27.2.1, macOS passed 798 tests in 141 suites including the 180-case reader run. The simulator passed 61 tests in five suites plus 17 SaveFlow tests in three suites. Both new regression paths passed on both destinations. Repository checks passed with `bun run check` and markdownlint on staged Markdown.

### Limits

Original PNG preservation remains open. The three APPLE-004 fixtures still re-encode on save. No schema, corrupt-record recovery, user notification, Web or shared code changes. This investigation covers an encoder error before mutation. It does not cover later disk failures, resource exhaustion, device behavior, separate process restarts for this fix or stage 3 publication isolation. Keep A10, SHARED-003 and Web 1.3 open.
