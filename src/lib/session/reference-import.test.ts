// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { openSession, type SessionHandle } from './session';
import { SessionStorage } from './session-storage';
import { useCloneableBlobs } from './storage-fixtures';

useCloneableBlobs();

vi.mock('$lib/reference-images/decode-reference-blob', () => ({
	decodeReferenceBlob: async () => ({
		width: 1,
		height: 1,
		data: new Uint8ClampedArray([10, 20, 30, 255])
	})
}));

function image(name: string) {
	return {
		name,
		sourceBlob: new Blob([name]),
		sourceRgba: new Uint8Array([10, 20, 30, 255]),
		naturalWidth: 1,
		naturalHeight: 1
	};
}

afterEach(() => {
	vi.restoreAllMocks();
	indexedDB.deleteDatabase('dotorixel-studio');
});

function delayNextWrite() {
	const stored = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const write = SessionStorage.prototype.writeSession;
	vi.spyOn(SessionStorage.prototype, 'writeSession').mockImplementationOnce(async function (
		this: SessionStorage,
		...args
	) {
		await write.apply(this, args);
		stored.resolve();
		await release.promise;
	});
	return { stored: stored.promise, release: release.resolve };
}

it.each(['exit', 'discard'])('keeps the imported layer after a zoom and %s write', async (operation) => {
	const { workspace, session } = await openSession({});
	const storage = await SessionStorage.open();
	const other = workspace.activeTab;
	const tab = workspace.addTab();
	await session.flush();
	const gate = delayNextWrite();
	try {
		const importing = session.importReferenceLayer(tab, image('new.png'));
		await gate.stored;
		tab.zoomIn();
		const concurrent = operation === 'exit'
			? session.flush('exit')
			: session.discardTab(other.documentId, () => workspace.closeTab(0));
		if (operation === 'discard') await concurrent;
		gate.release();
		await Promise.all([importing, concurrent]);
		const id = tab.layerProjection.referenceLayer?.id;
		expect(id).toBeDefined();
		await vi.waitFor(async () => {
			expect((await storage.getDocument(tab.documentId))?.activeLayerId).toBe(id);
		});
		const reopened = await openSession({});
		try {
			expect(reopened.workspace.activeTab.layerProjection.referenceLayer?.id).toBe(id);
		} finally {
			reopened.session.dispose();
		}
	} finally {
		gate.release();
		session.dispose();
		storage.close();
	}
});

it.each(['immediate', 'retry'])('recovers both history branches after publish failure (%s)', async (recovery) => {
	const notify = vi.fn();
	const { workspace, session } = await openSession({ onSaveProblemChange: notify });
	const storage = await SessionStorage.open();
	const tab = workspace.activeTab;
	try {
		tab.addLayer('kept');
		tab.addLayer('future');
		tab.undo();
		await session.flush();
		const before = tab.toSnapshot();
		vi.spyOn(tab, 'setReferenceLayer').mockImplementationOnce(() => {
			if (recovery === 'retry') {
				vi.spyOn(SessionStorage.prototype, 'writeSession').mockRejectedValueOnce(new Error('Abort'));
			}
			throw new Error('Publish failed');
		});
		await expect(session.importReferenceLayer(tab, image('rejected.png'))).rejects.toThrow('Publish failed');
		expect(tab.toSnapshot()).toEqual(before);
		if (recovery === 'retry') {
			expect(notify).toHaveBeenCalledWith('unknown');
			await session.flush();
			expect(notify).toHaveBeenLastCalledWith(null);
		}
		expect((await storage.getDocument(tab.documentId))?.activeLayerId).toBe(before.activeLayerId);
		tab.redo();
		expect(tab.toSnapshot().layers.at(-1)?.name).toBe('future');
		tab.undo();
		tab.undo();
		expect(tab.toSnapshot().layers).toHaveLength(1);
	} finally {
		storage.close();
		session.dispose();
	}
});

it.each(['switch', 'close', 'cancel'])('releases a pending import on stroke owner %s', async (action) => {
	const { workspace, input, session } = await openSession({});
	const storage = await SessionStorage.open();
	const other = workspace.activeTab;
	const tab = workspace.addTab();
	await session.flush();
	const waiting = vi.spyOn(tab, 'whenStrokeEnds');
	try {
		const importing = session.importReferenceLayer(tab, image('new.png'));
		workspace.setActiveTool('pencil');
		input.handleDrawStart(0, 'mouse');
		input.handleDraw({ x: 1, y: 0 }, null);
		await vi.waitFor(() => expect(waiting).toHaveBeenCalled());
		if (action === 'close') workspace.closeTab(1);
		else workspace.setActiveTab(0);
		expect(tab.isDrawing).toBe(false);
		if (action === 'cancel') input.handleDrawCancel();
		else input.handleDrawEnd();
		await importing;
		input.handleDrawStart(0, 'mouse');
		input.handleDraw({ x: 0, y: 0 }, null);
		input.handleDrawEnd();
		await session.flush();
		const layer = (await storage.getDocument(other.documentId))?.layers[0];
		expect(layer?.kind === 'pixel' && layer.cels[0].pixels[3]).toBe(255);
		if (action !== 'close') {
			expect(tab.document.composite()[7]).toBe(255);
			expect(tab.layerProjection.referenceLayer?.name).toBe('new.png');
		}
	} finally {
		if (tab.isDrawing) tab.drawEnd();
		storage.close();
		await disposeAndWaitForStorageClose(session);
	}
});

async function disposeAndWaitForStorageClose(session: SessionHandle) {
	const close = vi.spyOn(SessionStorage.prototype, 'close');
	session.dispose();
	await vi.waitFor(() => expect(close).toHaveBeenCalled());
}

it.each(['commit', 'abort'])('exit queued before reference %s uses the transaction outcome', async (outcome) => {
	const { workspace, session } = await openSession({});
	const storage = await SessionStorage.open();
	const tab = workspace.activeTab;
	try {
		await session.importReferenceLayer(tab, image('red.png'));
		await session.flush();
		await session.saveDocumentAs(tab.documentId);
		const commits = vi.spyOn(IDBTransaction.prototype, 'commit');
		if (outcome === 'abort') {
			commits.mockImplementationOnce(function (this: IDBTransaction) {
				this.abort();
			});
		}
		const importing = session.importReferenceLayer(tab, image('blue.png'));
		tab.addLayer('later');
		const first = session.flush('exit');
		const second = session.flush('exit');
		const submittedBeforeYield = commits.mock.calls.length;
		// Queue the read before any promise continuation can submit a repair.
		const immediate = storage.getDocument(tab.documentId);
		if (outcome === 'abort') await expect(importing).rejects.toThrow();
		else await importing;
		await Promise.all([first, second]);
		// Each exit must reach the browser even if no further event is delivered.
		expect(submittedBeforeYield).toBe(3);
		const expected = outcome === 'abort' ? 'red.png' : 'blue.png';
		const snapshots = [await immediate, await storage.getDocument(tab.documentId)];
		const review = await storage.review();
		for (const doc of snapshots) {
			expect(doc?.saved).toBe(true);
			expect(doc?.layers[0].name).toBe(expected);
			expect(doc?.layers.map(layer => layer.name)).toContain('later');
		}
		expect(review).toEqual([]);
	} finally {
		session.dispose();
		storage.close();
	}
});

it('a removed replacement target stays removed across exit, rejection and retry', async () => {
	const { workspace, session } = await openSession({});
	const storage = await SessionStorage.open();
	const tab = workspace.activeTab;
	await session.importReferenceLayer(tab, image('red.png'));
	await session.flush();
	const gate = delayNextWrite();
	try {
		const importing = session.importReferenceLayer(tab, image('blue.png'));
		await gate.stored;
		tab.removeLayer(tab.layerProjection.referenceLayer!.id);
		const exit = session.flush('exit');
		expect((await storage.getDocument(tab.documentId))?.layers).toHaveLength(1);
		gate.release();
		await expect(importing).rejects.toThrow('Reference target changed');
		await exit;
		await session.flush();
		expect((await storage.getDocument(tab.documentId))?.layers).toHaveLength(1);
		tab.undo();
		expect(tab.layerProjection.referenceLayer?.name).toBe('red.png');
		tab.redo();
		expect(tab.layerProjection.referenceLayer).toBeFalsy();
	} finally {
		gate.release();
		session.dispose();
		storage.close();
	}
});

it('an exit preserves automatic reference naming and a later layer before publication', async () => {
	const { workspace, session } = await openSession({});
	const storage = await SessionStorage.open();
	const tab = workspace.activeTab;
	await session.flush();
	const gate = delayNextWrite();
	try {
		const importing = session.importReferenceLayer(tab, image(''));
		await gate.stored;
		tab.addLayer('later');
		const exit = session.flush('exit');
		const stored = await storage.getDocument(tab.documentId);
		gate.release();
		await Promise.all([importing, exit]);
		const published = tab.toSnapshot();
		expect(stored?.automaticLayerNames).toEqual(published.automaticLayerNames);
		expect(stored?.nextLayerNumber).toBe(published.nextLayerNumber);
		expect(stored?.layers.map(layer => layer.id)).toEqual(published.layers.map(layer => layer.id));
		tab.undo();
		expect(tab.layerProjection.referenceLayer).toBeFalsy();
		expect(tab.toSnapshot().layers.at(-1)?.name).toBe('later');
		tab.redo();
		expect(tab.toSnapshot()).toEqual(published);
	} finally {
		gate.release();
		session.dispose();
		storage.close();
	}
});

it('discarding the import target during a tab switch prevents late recreation', async () => {
	const { workspace, session } = await openSession({});
	const storage = await SessionStorage.open();
	const other = workspace.activeTab;
	const target = workspace.addTab();
	await session.flush();
	const gate = delayNextWrite();
	try {
		const importing = session.importReferenceLayer(target, image('new.png'));
		await gate.stored;
		target.addLayer('discarded');
		workspace.setActiveTab(0);
		other.addLayer('kept');
		const discard = session.discardTab(target.documentId, () => workspace.closeTab(1));
		const exit = session.flush('exit');
		await discard;
		gate.release();
		await Promise.all([importing, exit]);
		expect(await storage.getDocument(target.documentId)).toBeUndefined();
		expect((await storage.getWorkspace())?.tabOrder).toEqual([other.documentId]);
		expect((await storage.getDocument(other.documentId))?.layers.at(-1)?.name).toBe('kept');
	} finally {
		gate.release();
		session.dispose();
		storage.close();
	}
});

it('submits the live stroke without either PNG after the replacement commits', async () => {
	const { workspace, input, session } = await openSession({});
	const tab = workspace.activeTab;
	const storage = await SessionStorage.open();
	try {
		const pixelId = tab.toSnapshot().activeLayerId;
		await session.importReferenceLayer(tab, image('red.png'));
		tab.setActiveLayer(pixelId);
		await session.flush();
		const waiting = vi.spyOn(tab, 'whenStrokeEnds');
		const importing = session.importReferenceLayer(tab, image('blue.png'));
		input.handleDrawStart(0, 'mouse');
		input.handleDraw({ x: 1, y: 0 }, null);
		await vi.waitFor(() => expect(waiting).toHaveBeenCalled());
		const writes = vi.spyOn(IDBObjectStore.prototype, 'put');
		const appends = vi.spyOn(IDBObjectStore.prototype, 'add');
		const commits = vi.spyOn(IDBTransaction.prototype, 'commit');
		const exit = session.flush('exit');
		expect(commits).toHaveBeenCalledOnce();
		expect(writes.mock.contexts.map(store => store instanceof IDBObjectStore && store.name)).toEqual(['pins','workspace', 'workspace']);
		const [, layout, view] = writes.mock.calls.map(([value]) => value);
		expect(layout).toMatchObject({ id: 'current', lives: view.id });
		expect(appends.mock.contexts.map(store => store instanceof IDBObjectStore && store.name)).toEqual(['cels','documents','versions']);
		const row = appends.mock.calls[1][0];
		expect(row.id).toBe(tab.documentId);
		expect(row.layers.map((layer: { kind: string }) => layer.kind)).toEqual(['reference', 'pixel']);
		expect(row.conditional.layer.name).toBe('blue.png');
		// Both full PNGs must be absent from every synchronous submission.
		for (const [value] of [...writes.mock.calls, ...appends.mock.calls]) {
			JSON.stringify(value, (_, item) => {
				expect(item).not.toBeInstanceOf(Blob);
				return item;
			});
		}
		const stored = (await storage.getDocument(tab.documentId))!;
		expect(stored.layers[0].name).toBe('blue.png');
		const pixel = stored.layers[1];
		expect(pixel.kind === 'pixel' && pixel.cels[0].pixels[7]).toBe(255);
		input.handleDrawEnd();
		await Promise.all([importing, exit]);
		tab.undo();
		expect(tab.layerProjection.referenceLayer?.name).toBe('red.png');
		tab.redo();
		expect(tab.layerProjection.referenceLayer?.name).toBe('blue.png');
	} finally {
		if (tab.isDrawing) tab.drawEnd();
		storage.close();
		session.dispose();
	}
});

it.each(['move', 'undo', 'redo'])('a placement %s supersedes a pending replacement', async (change) => {
	const { workspace, session } = await openSession({});
	const storage = await SessionStorage.open();
	const tab = workspace.activeTab;
	await session.importReferenceLayer(tab, image('red.png'));
	const id = tab.layerProjection.referenceLayer!.id;
	const moved = { x: 2, y: 3, scale: 1, rotation: 0 as const };
	if (change !== 'move') tab.setReferencePlacement(id, moved);
	if (change === 'redo') tab.undo();
	await session.flush();
	const gate = delayNextWrite();
	try {
		const importing = session.importReferenceLayer(tab, image('blue.png'));
		await gate.stored;
		if (change === 'move') tab.setReferencePlacement(id, moved);
		else if (change === 'undo') tab.undo();
		else tab.redo();
		const expected = tab.toSnapshot().layers[0];
		expect(expected.kind).toBe('reference');
		const exit = session.flush('exit');
		const immediate = await storage.getDocument(tab.documentId);
		gate.release();
		await expect(importing).rejects.toThrow('Reference target changed');
		await exit;
		await session.flush();
		for (const doc of [immediate, await storage.getDocument(tab.documentId)]) {
			expect(doc!.layers[0]).toMatchObject({
				id, name: 'red.png', placement: expected.kind === 'reference' && expected.placement
			});
		}
	} finally {
		gate.release();
		storage.close();
		await disposeAndWaitForStorageClose(session);
	}
});
