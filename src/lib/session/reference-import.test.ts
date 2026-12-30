// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { openSession, type SessionHandle } from './session';
import { SessionStorage } from './session-storage';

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
	indexedDB.deleteDatabase('dotorixel');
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
