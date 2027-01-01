// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi, type MockInstance } from 'vitest';
import type { WorkspaceSnapshot, TabSnapshot } from '$lib/canvas/workspace-snapshot';
import {
	tabSnapshotFixture,
	type TabSnapshotFixtureOpts
} from '$lib/canvas/workspace-snapshot-fixtures';
import { initialBlank, expectClosedBlank } from './storage-fixtures';
import { AutoSave } from './auto-save';
import { SessionPersistence } from './session-persistence';
import { SessionStorage } from './session-storage';

function makeTab(overrides: TabSnapshotFixtureOpts = {}): TabSnapshot {
	return tabSnapshotFixture({ name: 'Untitled 1', width: 16, height: 16, ...overrides });
}

function makeSnapshot(
	overrides: Partial<WorkspaceSnapshot> = {},
	tabs?: TabSnapshot[]
): WorkspaceSnapshot {
	return {
		tabs: tabs ?? [makeTab()],
		activeTabIndex: 0,
		sharedState: {
			activeTool: 'pencil',
			foregroundColor: { r: 0, g: 0, b: 0, a: 255 },
			backgroundColor: { r: 255, g: 255, b: 255, a: 255 },
			recentColors: []
		},
		...overrides
	};
}

function writtenDocumentIds(writeSpy: MockInstance<SessionStorage['writeSession']>): string[][] {
	return writeSpy.mock.calls.map(([, documents]) => documents.map((doc) => doc.id));
}

describe('AutoSave', () => {
	let storage: SessionStorage;
	let persistence: SessionPersistence;
	let currentSnapshot: WorkspaceSnapshot;
	let autoSave: AutoSave;

	beforeEach(async () => {
		storage = await SessionStorage.open();
		persistence = new SessionPersistence(storage);
		currentSnapshot = makeSnapshot();
		autoSave = new AutoSave(persistence, () => currentSnapshot, 3000);
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
	});

	afterEach(() => {
		autoSave.dispose();
		storage.close();
		indexedDB.deleteDatabase('dotorixel-studio');
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it('batches rapid changes into a single save', async () => {
		const saveSpy = vi.spyOn(persistence, 'save');

		autoSave.markWorkspaceDirty();
		vi.advanceTimersByTime(1000);
		autoSave.markWorkspaceDirty();
		vi.advanceTimersByTime(1000);
		autoSave.markWorkspaceDirty();

		// 3 seconds from the LAST markDirty, not the first
		vi.advanceTimersByTime(3000);
		await autoSave.flush();

		expect(saveSpy).toHaveBeenCalledTimes(1);
	});

	it('does not save again after dirty flag is cleared', async () => {
		const saveSpy = vi.spyOn(persistence, 'save');

		autoSave.markWorkspaceDirty();
		await autoSave.flush();
		expect(saveSpy).toHaveBeenCalledTimes(1);

		// Second flush without new changes — should not save
		await autoSave.flush();
		expect(saveSpy).toHaveBeenCalledTimes(1);
	});

	it('flush does not save when nothing is dirty', async () => {
		const saveSpy = vi.spyOn(persistence, 'save');

		await autoSave.flush();

		expect(saveSpy).not.toHaveBeenCalled();
	});

	it('flush saves immediately without waiting for debounce', async () => {
		autoSave.markDirty('doc-1');

		// Don't advance time at all — flush should save right away
		await autoSave.flush();

		const ws = await storage.getWorkspace();
		expect(ws).toBeDefined();
		expect(ws!.tabOrder).toHaveLength(1);
	});

	it('only writes dirty documents to IndexedDB', async () => {
		currentSnapshot = makeSnapshot({}, [
			makeTab({ id: 'doc-1' }),
			makeTab({ id: 'doc-2' })
		]);

		// Initial full save — mark both documents dirty
		autoSave.markDirty('doc-1');
		autoSave.markDirty('doc-2');
		await autoSave.flush();

		const writeSpy = vi.spyOn(storage, 'writeSession');

		// Mark only the second tab as dirty
		autoSave.markDirty('doc-2');
		await autoSave.flush();

		// Only the dirty document was written
		expect(writtenDocumentIds(writeSpy)).toEqual([['doc-2']]);
	});

	it('workspace-only changes save the workspace record without rewriting any document', async () => {
		currentSnapshot = makeSnapshot({}, [
			makeTab({ id: 'doc-1' }),
			makeTab({ id: 'doc-2' })
		]);
		autoSave.markDirty('doc-1');
		autoSave.markDirty('doc-2');
		await autoSave.flush();

		const writeSpy = vi.spyOn(storage, 'writeSession');
		currentSnapshot = makeSnapshot(
			{
				sharedState: {
					activeTool: 'line',
					foregroundColor: { r: 1, g: 2, b: 3, a: 255 },
					backgroundColor: { r: 4, g: 5, b: 6, a: 255 },
					recentColors: []
				}
			},
			[...currentSnapshot.tabs]
		);

		autoSave.markWorkspaceDirty();
		await autoSave.flush();

		expect(writtenDocumentIds(writeSpy)).toEqual([[]]);
		const ws = await storage.getWorkspace();
		expect(ws!.sharedState.activeTool).toBe('line');
		expect(ws!.sharedState.foregroundColor).toEqual({ r: 1, g: 2, b: 3, a: 255 });
	});

	it('closing a tab does not rewrite the remaining documents', async () => {
		currentSnapshot = makeSnapshot({}, [
			makeTab({ id: 'doc-1' }),
			makeTab({ id: 'doc-2' })
		]);
		autoSave.markDirty('doc-1');
		autoSave.markDirty('doc-2');
		await autoSave.flush();

		const writeSpy = vi.spyOn(storage, 'writeSession');
		currentSnapshot = makeSnapshot({}, [makeTab({ id: 'doc-1' })]);
		autoSave.notifyTabRemoved('doc-2');
		await autoSave.flush();

		expect(writtenDocumentIds(writeSpy)).toEqual([[]]);
		expect((await storage.getWorkspace())!.tabOrder).toEqual(['doc-1']);
	});

	it('removes the closed blank from the restored strip and recovery on save', async () => {
		currentSnapshot = makeSnapshot({}, [
			makeTab({ id: 'doc-1' }),
			initialBlank(makeTab({ id: 'doc-2' }))
		]);

		// Initial full save
		autoSave.markDirty('doc-1');
		autoSave.markDirty('doc-2');
		await autoSave.flush();

		// Simulate closing tab: update snapshot and notify
		currentSnapshot = makeSnapshot({}, [
			makeTab({ id: 'doc-1' })
		]);
		autoSave.notifyTabRemoved('doc-2');
		await autoSave.flush();

		await expectClosedBlank(storage, 'doc-2');
		// Remaining document still exists
		const ws = await storage.getWorkspace();
		expect(ws!.tabOrder).toHaveLength(1);
		expect(await storage.getDocument(ws!.tabOrder[0])).toBeDefined();
	});

	it('saves to IndexedDB after debounce interval', async () => {
		autoSave.markDirty('doc-1');

		// Before debounce: nothing saved yet
		expect(await storage.getWorkspace()).toBeUndefined();

		// Fire the debounce timer, then wait for the in-flight save
		vi.advanceTimersByTime(3000);
		await autoSave.flush();

		const ws = await storage.getWorkspace();
		expect(ws).toBeDefined();
		expect(ws!.tabOrder).toHaveLength(1);
	});

	describe('strokes', () => {
		function holdSaves() {
			const saves: {
				activeTool: string;
				documentIds: string[];
				finish: () => void;
				fail: (error: Error) => void;
			}[] = [];
			let running = 0;
			let maxRunning = 0;
			vi.spyOn(persistence, 'save').mockImplementation((snapshot, documentIds) => {
				running++;
				maxRunning = Math.max(maxRunning, running);
				return new Promise<void>((resolve, reject) => {
					saves.push({
						activeTool: snapshot.sharedState.activeTool,
						documentIds: [...documentIds],
						finish: resolve,
						fail: reject
					});
				}).finally(() => running--);
			});
			return { saves, maxRunning: () => maxRunning };
		}

		function setSnapshotTool(activeTool: 'line' | 'eraser' | 'rectangle') {
			currentSnapshot = {
				...currentSnapshot,
				sharedState: { ...currentSnapshot.sharedState, activeTool }
			};
		}

		it('does not let a late older error replace a newer quota warning', async () => {
			vi.spyOn(console, 'error').mockImplementation(() => {});
			const notify = vi.fn();
			currentSnapshot = makeSnapshot({}, [makeTab({ id: 'a' })]);
			autoSave = new AutoSave(persistence, () => currentSnapshot, 3000, notify);
			const { saves } = holdSaves();
			autoSave.commitStroke('a');
			autoSave.markDirty('a');
			const exiting = autoSave.flush('exit');
			saves[1].fail(new DOMException('full', 'QuotaExceededError'));
			await vi.waitFor(() => expect(notify).toHaveBeenCalledWith('quota'));
			saves[0].fail(new Error('earlier'));
			await vi.waitFor(() => expect(saves).toHaveLength(3));
			const waiting = [...notify.mock.calls];
			saves[2].finish();
			await exiting;
			expect(waiting).toEqual([['quota']]);
			expect(notify.mock.calls).toEqual([['quota'], [null]]);
		});

		it('ignores a stale failed response after a newer save of the same work commits', async () => {
			vi.spyOn(console, 'error').mockImplementation(() => {});
			const notify = vi.fn();
			currentSnapshot = makeSnapshot({}, [makeTab({ id: 'a' })]);
			autoSave = new AutoSave(persistence, () => currentSnapshot, 3000, notify);
			const { saves } = holdSaves();
			autoSave.commitStroke('a');
			autoSave.markDirty('a');
			const exiting = autoSave.flush('exit');
			saves[1].finish();
			await vi.advanceTimersByTimeAsync(0);
			saves[0].fail(new Error('earlier'));
			await vi.advanceTimersByTimeAsync(0);
			saves[2]?.finish();
			await exiting;
			expect(notify).not.toHaveBeenCalled();
			expect(saves).toHaveLength(2);
		});

		it('keeps the warning if another edit is waiting when retry completes', async () => {
			const notify = vi.fn();
			const id = currentSnapshot.tabs[0].id;
			autoSave = new AutoSave(persistence, () => currentSnapshot, 3000, notify);
			const { saves } = holdSaves();
			autoSave.markDirty(id);
			const failed = autoSave.flush();
			saves[0].fail(new Error('failure'));
			await expect(failed).rejects.toThrow('failure');
			const retry = autoSave.flush();
			autoSave.markDirty(id);
			const latest = autoSave.flush();
			saves[1].finish();
			await retry;
			await vi.waitFor(() => expect(saves).toHaveLength(3));
			const waiting = [...notify.mock.calls];
			saves[2].finish();
			await latest;
			expect(waiting).toEqual([['unknown']]);
			expect(notify.mock.calls).toEqual([['unknown'], [null]]);
		});

		it('keeps one warning across unrelated exit writes and failed retries', async () => {
			vi.spyOn(console, 'error').mockImplementation(() => {});
			const notify = vi.fn();
			currentSnapshot = makeSnapshot({}, [makeTab({ id: 'a' }), makeTab({ id: 'b' })]);
			autoSave = new AutoSave(persistence, () => currentSnapshot, 3000, notify);
			const { saves } = holdSaves();
			const quota = new DOMException('Storage full', 'QuotaExceededError');
			autoSave.commitStroke('a');
			autoSave.markDirty('b');
			const exiting = autoSave.flush('exit');
			expect(saves[1].documentIds).toEqual(['b', 'a']);
			saves[0].fail(quota);
			await vi.waitFor(() => expect(notify).toHaveBeenCalledWith('quota'));
			saves[1].finish();
			await vi.waitFor(() => expect(saves).toHaveLength(3));
			expect(saves[2].documentIds).toEqual(['a']);
			saves[2].fail(quota);
			await expect(exiting).rejects.toBe(quota);
			expect(notify.mock.calls).toEqual([['quota']]);

			const retry = autoSave.flush();
			saves[3].finish();
			await retry;
			expect(notify.mock.calls).toEqual([['quota'], [null]]);
		});

		it('tracks recovery per document when a newer exit failure arrives first', async () => {
			vi.spyOn(console, 'error').mockImplementation(() => {});
			const notify = vi.fn();
			currentSnapshot = makeSnapshot({}, [makeTab({ id: 'a' }), makeTab({ id: 'b' })]);
			autoSave = new AutoSave(persistence, () => currentSnapshot, 3000, notify);
			const { saves } = holdSaves();
			autoSave.markDirty('a');
			const first = autoSave.flush();
			saves[0].fail(new Error('first failure'));
			await expect(first).rejects.toThrow();
			const retry = autoSave.flush();
			autoSave.markDirty('b');
			const exiting = autoSave.flush('exit');
			expect(saves[2].documentIds).toEqual(['b', 'a']);
			saves[2].fail(new DOMException('Storage full', 'QuotaExceededError'));
			await vi.waitFor(() => expect(notify).toHaveBeenLastCalledWith('quota'));
			saves[1].finish();
			await retry;
			await vi.waitFor(() => expect(saves).toHaveLength(4));
			expect(notify.mock.calls).toEqual([['unknown'], ['quota']]);
			expect(saves[3].documentIds).toEqual(['b']);
			saves[3].finish();
			await exiting;
			expect(notify).toHaveBeenLastCalledWith(null);
		});

		it('does not revive a discarded document when its save fails late', async () => {
			const notify = vi.fn();
			autoSave = new AutoSave(persistence, () => currentSnapshot, 3000, notify);
			const { saves } = holdSaves();
			const id = currentSnapshot.tabs[0].id;
			autoSave.markDirty(id);
			const pending = autoSave.flush();
			currentSnapshot = makeSnapshot({}, [makeTab({ id: 'other' })]);
			autoSave.notifyTabRemoved(id);
			autoSave.notifyDocumentDeleted(id);
			saves[0].fail(new Error('late failure'));
			await expect(pending).rejects.toThrow('late failure');
			const retry = autoSave.flush();
			expect(saves[1].documentIds).toEqual([]);
			saves[1].finish();
			await retry;
			expect(notify).not.toHaveBeenCalled();
		});

		it('still retries the other document in a failed batch after discarding one', async () => {
			const notify = vi.fn();
			currentSnapshot = makeSnapshot({}, [makeTab({ id: 'a' }), makeTab({ id: 'b' })]);
			autoSave = new AutoSave(persistence, () => currentSnapshot, 3000, notify);
			const { saves } = holdSaves();
			autoSave.markDirty('a');
			autoSave.markDirty('b');
			const pending = autoSave.flush();
			autoSave.notifyTabRemoved('a');
			autoSave.notifyDocumentDeleted('a');
			saves[0].fail(new Error('late failure'));
			await expect(pending).rejects.toThrow();
			expect(notify.mock.calls).toEqual([['unknown']]);
			currentSnapshot = makeSnapshot({}, [makeTab({ id: 'b' })]);
			const retry = autoSave.flush();
			expect(saves[1].documentIds).toEqual(['b']);
			saves[1].finish();
			await retry;
			expect(notify.mock.calls).toEqual([['unknown'], [null]]);
		});

		it('waits for workspace recovery after the failed document is deleted', async () => {
			const notify = vi.fn();
			autoSave = new AutoSave(persistence, () => currentSnapshot, 3000, notify);
			const id = currentSnapshot.tabs[0].id;
			const error = new DOMException('Storage full', 'QuotaExceededError');
			vi.spyOn(storage, 'writeSession').mockRejectedValueOnce(error).mockRejectedValueOnce(error);
			autoSave.markDirty(id);
			await expect(autoSave.flush()).rejects.toBe(error);
			currentSnapshot = makeSnapshot({}, [makeTab({ id: 'other' })]);
			autoSave.notifyTabRemoved(id);
			autoSave.notifyDocumentDeleted(id);
			await expect(autoSave.flush()).rejects.toBe(error);
			expect(notify.mock.calls).toEqual([['quota']]);
			await autoSave.flush();
			expect(notify.mock.calls).toEqual([['quota'], [null]]);
		});

		it('does not treat a missing document or an empty flush as recovery', async () => {
			const notify = vi.fn();
			const original = currentSnapshot;
			const id = original.tabs[0].id;
			autoSave = new AutoSave(persistence, () => currentSnapshot, 3000, notify);
			vi.spyOn(storage, 'writeSession').mockRejectedValueOnce(new Error('QuotaExceededError'));
			autoSave.markDirty(id);
			await expect(autoSave.flush()).rejects.toThrow();
			currentSnapshot = makeSnapshot({}, [makeTab({ id: 'other' })]);
			await autoSave.flush();
			await autoSave.flush();
			expect(notify.mock.calls).toEqual([['unknown']]);
			currentSnapshot = original;
			autoSave.markDirty(id);
			await autoSave.flush();
			expect(notify.mock.calls).toEqual([['unknown'], [null]]);
		});

		it('a committed stroke saves its document without waiting for the debounce', async () => {
			currentSnapshot = makeSnapshot({}, [makeTab({ id: 'doc-1' })]);

			autoSave.commitStroke('doc-1');
			await autoSave.whenIdle();

			expect(await storage.getDocument('doc-1')).toBeDefined();
			expect((await storage.getWorkspace())!.tabOrder).toEqual(['doc-1']);
		});

		it('pointer samples of a live stroke write nothing', () => {
			const saveSpy = vi.spyOn(persistence, 'save');

			for (let sample = 0; sample < 100; sample++) {
				autoSave.markStrokeInProgress('doc-1');
				vi.advanceTimersByTime(100);
			}

			expect(saveSpy).not.toHaveBeenCalled();
		});

		it('strokes, the timer, and flush during a running save share one follow-up with the latest state', async () => {
			const { saves, maxRunning } = holdSaves();
			autoSave.commitStroke('doc-1');
			expect(saves).toHaveLength(1);

			setSnapshotTool('line');
			autoSave.commitStroke('doc-2');
			autoSave.markWorkspaceDirty();
			vi.advanceTimersByTime(3000);
			const flushed = autoSave.flush();
			setSnapshotTool('eraser');
			autoSave.commitStroke('doc-3');
			expect(saves).toHaveLength(1);

			saves[0].finish();
			await vi.waitFor(() => expect(saves).toHaveLength(2));
			expect(saves[1]).toMatchObject({ activeTool: 'eraser', documentIds: ['doc-2', 'doc-3'] });

			saves[1].finish();
			await flushed;
			await autoSave.whenIdle();
			expect(saves).toHaveLength(2);
			expect(maxRunning()).toBe(1);
		});

		it('queues the latest stroke in IndexedDB before the exit handler returns', async () => {
			const pixels = new Uint8Array([0, 0, 0, 255]);
			currentSnapshot = makeSnapshot({}, [tabSnapshotFixture({ id: 'doc-1', pixels })]);
			autoSave.commitStroke('doc-1');
			pixels[0] = 255;
			autoSave.commitStroke('doc-1');

			const exiting = autoSave.flush('exit');
			// Queue a read now, before a completion callback can start another write.
			const queued = await storage.getDocument('doc-1');
			await exiting;
			expect(queued?.layers[0]).toMatchObject({ cels: [{ pixels }] });
			expect(await storage.getDocument('doc-1')).toEqual(queued);
		});

		it('submits each new live edit once on exit and restores cancelled pixels', async () => {
			const pixels = new Uint8Array([0, 0, 0, 255]);
			currentSnapshot = makeSnapshot({}, [tabSnapshotFixture({ id: 'doc-1', pixels })]);
			const writes = vi.spyOn(storage, 'writeSession');
			autoSave.commitStroke('doc-1');
			pixels[0] = 255;
			autoSave.markStrokeInProgress('doc-1');
			const first = autoSave.flush('exit');
			const submitted = storage.getDocument('doc-1');
			const repeated = autoSave.flush('exit');
			expect(writes).toHaveBeenCalledTimes(2);

			pixels[1] = 255;
			autoSave.markStrokeInProgress('doc-1');
			const latest = autoSave.flush('exit');
			expect(writes).toHaveBeenCalledTimes(3);
			const updated = storage.getDocument('doc-1');

			pixels[0] = pixels[1] = 0;
			autoSave.discardStroke('doc-1');
			await Promise.all([first, repeated, latest, autoSave.whenIdle()]);
			expect((await submitted)?.layers[0]).toMatchObject({
				cels: [{ pixels: new Uint8Array([255, 0, 0, 255]) }]
			});
			expect((await updated)?.layers[0]).toMatchObject({
				cels: [{ pixels: new Uint8Array([255, 255, 0, 255]) }]
			});
			expect((await storage.getDocument('doc-1'))?.layers[0]).toMatchObject({ cels: [{ pixels }] });
		});

		it('retries a failed live stroke exit write while the page remains open', async () => {
			vi.spyOn(console, 'error').mockImplementation(() => {});
			const { saves } = holdSaves();
			autoSave.commitStroke('doc-1');
			autoSave.markStrokeInProgress('doc-2');
			const exiting = autoSave.flush('exit');
			expect(saves[1]?.documentIds).toEqual(['doc-2', 'doc-1']);
			saves[1].fail(new Error('exit failed'));
			saves[0].finish();
			await vi.waitFor(() => expect(saves[2]?.documentIds).toEqual(['doc-2']));
			saves[2].finish();
			await exiting;
		});

		it('a single exit submits a debounced edit during a stroke save without an existing follow-up', async () => {
			const { saves } = holdSaves();
			autoSave.commitStroke('doc-1');
			autoSave.markDirty('doc-2');
			expect(saves).toHaveLength(1);

			const exiting = autoSave.flush('exit');
			expect(saves.map((save) => save.documentIds)).toEqual([['doc-1'], ['doc-2', 'doc-1']]);
			const hidden = autoSave.flush('exit');
			saves[0].finish();
			saves[1].finish();
			await Promise.all([exiting, hidden, autoSave.whenIdle()]);
			vi.advanceTimersByTime(3000);
			expect(saves).toHaveLength(2);
		});

		it('repeated exits drain queued writes and preserve later edits if the page stays open', async () => {
			const { saves } = holdSaves();
			autoSave.commitStroke('doc-1');
			autoSave.commitStroke('doc-2');
			const exiting = autoSave.flush('exit');
			autoSave.markStrokeInProgress('cancelled');
			autoSave.discardStroke('cancelled');
			const hidden = autoSave.flush('exit');
			expect(saves.map((save) => save.documentIds)).toEqual([
				['doc-1'], ['doc-2', 'doc-1'], ['doc-1', 'doc-2']
			]);

			saves[0].finish();
			await vi.advanceTimersByTimeAsync(0);
			setSnapshotTool('eraser');
			autoSave.commitStroke('doc-3');
			expect(saves).toHaveLength(3);
			saves[1].finish();
			saves[2].finish();
			await vi.waitFor(() => expect(saves).toHaveLength(4));
			expect(saves[3]).toMatchObject({ activeTool: 'eraser', documentIds: ['doc-3'] });
			saves[3].finish();
			await Promise.all([exiting, hidden, autoSave.whenIdle()]);
			expect(saves).toHaveLength(4);
		});

		it('retries failed writes with the latest snapshot after an exit is interrupted', async () => {
			vi.spyOn(console, 'error').mockImplementation(() => {});
			const { saves } = holdSaves();
			autoSave.commitStroke('doc-1');
			autoSave.commitStroke('doc-2');
			const exiting = autoSave.flush('exit');
			saves[0].fail(new Error('first write failed'));
			setSnapshotTool('rectangle');
			saves[1].fail(new Error('exit write failed'));

			await vi.waitFor(() => expect(saves).toHaveLength(3));
			expect(saves[2].activeTool).toBe('rectangle');
			expect(saves[2].documentIds.sort()).toEqual(['doc-1', 'doc-2']);
			saves[2].finish();
			await exiting;
		});

		it('keeps exit changes pending if both the exit write and its follow-up fail', async () => {
			vi.spyOn(console, 'error').mockImplementation(() => {});
			const { saves } = holdSaves();
			autoSave.commitStroke('doc-1');
			autoSave.commitStroke('doc-2');
			const exiting = autoSave.flush('exit');
			saves[0].finish();
			saves[1].fail(new Error('exit write failed'));
			await vi.waitFor(() => expect(saves).toHaveLength(3));
			saves[2].fail(new Error('retry failed'));
			await expect(exiting).rejects.toThrow('retry failed');

			const retry = autoSave.flush();
			expect(saves[3].documentIds).toEqual(['doc-2']);
			saves[3].finish();
			await retry;
		});

		it('a stroke that ends during the follow-up save gets a save of its own', async () => {
			const { saves, maxRunning } = holdSaves();
			autoSave.commitStroke('doc-1');
			autoSave.commitStroke('doc-1');
			saves[0].finish();
			await vi.waitFor(() => expect(saves).toHaveLength(2));

			autoSave.commitStroke('doc-1');
			saves[1].finish();
			await vi.waitFor(() => expect(saves).toHaveLength(3));
			saves[2].finish();
			await autoSave.whenIdle();
			expect(maxRunning()).toBe(1);
		});

		it('a failed save keeps its document pending for the next stroke', async () => {
			const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
			currentSnapshot = makeSnapshot({}, [makeTab({ id: 'doc-1' }), makeTab({ id: 'doc-2' })]);
			vi.spyOn(storage, 'writeSession').mockRejectedValueOnce(new Error('disk full'));

			autoSave.commitStroke('doc-1');
			await autoSave.whenIdle();
			expect(errorLog).toHaveBeenCalledOnce();
			expect(await storage.getDocument('doc-1')).toBeUndefined();

			autoSave.commitStroke('doc-2');
			await autoSave.whenIdle();
			expect(await storage.getDocument('doc-1')).toBeDefined();
			expect(await storage.getDocument('doc-2')).toBeDefined();
		});

		it('flush retries the changes of a running save that fails', async () => {
			vi.spyOn(console, 'error').mockImplementation(() => {});
			const { saves } = holdSaves();
			autoSave.commitStroke('doc-1');
			const flushed = autoSave.flush();

			saves[0].fail(new Error('disk full'));
			await vi.waitFor(() => expect(saves).toHaveLength(2));
			expect(saves[1].documentIds).toEqual(['doc-1']);
			saves[1].finish();
			await expect(flushed).resolves.toBeUndefined();
		});

		it('flush rejects when its own save fails, and a later flush stores the changes', async () => {
			currentSnapshot = makeSnapshot({}, [makeTab({ id: 'doc-1' })]);
			vi.spyOn(storage, 'writeSession').mockRejectedValueOnce(new Error('disk full'));
			autoSave.markDirty('doc-1');

			await expect(autoSave.flush()).rejects.toThrow('disk full');
			await autoSave.flush();

			expect(await storage.getDocument('doc-1')).toBeDefined();
		});

		it('flush in the middle of a stroke stores the document as it is', async () => {
			const writeSpy = vi.spyOn(storage, 'writeSession');
			currentSnapshot = makeSnapshot({}, [makeTab({ id: 'doc-1' })]);

			autoSave.markStrokeInProgress('doc-1');
			await autoSave.flush();

			expect(writtenDocumentIds(writeSpy)).toEqual([['doc-1']]);
		});

		it('a discarded stroke does not rewrite its document', async () => {
			const writeSpy = vi.spyOn(storage, 'writeSession');
			currentSnapshot = makeSnapshot({}, [makeTab({ id: 'doc-1' })]);

			autoSave.markStrokeInProgress('doc-1');
			autoSave.discardStroke('doc-1');
			await autoSave.flush();

			expect(writtenDocumentIds(writeSpy).flat()).toEqual([]);
		});

		it('discarding a stroke keeps a change its document already had pending', async () => {
			const writeSpy = vi.spyOn(storage, 'writeSession');
			currentSnapshot = makeSnapshot({}, [makeTab({ id: 'doc-1' })]);

			autoSave.markDirty('doc-1');
			autoSave.markStrokeInProgress('doc-1');
			autoSave.discardStroke('doc-1');
			await autoSave.flush();

			expect(writtenDocumentIds(writeSpy)).toEqual([['doc-1']]);
		});

		it('discarding a stroke that a save already stored rewrites the document', async () => {
			const writeSpy = vi.spyOn(storage, 'writeSession');
			currentSnapshot = makeSnapshot({}, [makeTab({ id: 'doc-1' })]);

			autoSave.markStrokeInProgress('doc-1');
			await autoSave.flush();
			autoSave.discardStroke('doc-1');
			await autoSave.flush();

			expect(writtenDocumentIds(writeSpy)).toEqual([['doc-1'], ['doc-1']]);
		});
	});
});
