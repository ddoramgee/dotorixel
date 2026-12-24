import type { DocumentRecord, WorkspaceRecord } from '../../src/lib/session/session-storage-types';

// Run inside page.evaluate on every poll. Read the workspace and
// its active document in one transaction so they reflect the same save.
export async function readStoredSession() {
	const db = await new Promise<IDBDatabase>((resolve, reject) => {
		const request = indexedDB.open('dotorixel');
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});

	try {
		const tx = db.transaction(['workspace', 'documents'], 'readonly');
		const current = tx.objectStore('workspace').get('current');
		const documents = tx.objectStore('documents').getAll();
		await new Promise<void>((resolve, reject) => {
			tx.oncomplete = () => resolve();
			tx.onabort = () => reject(tx.error);
		});

		const workspace: WorkspaceRecord | undefined = current.result;
		if (!workspace) return null;
		const id = workspace.tabOrder[workspace.activeTabIndex];
		const doc = (documents.result as DocumentRecord[]).find((record) => record.id === id);
		if (!doc) return null;

		const layer = doc.layers.find((candidate) => candidate.id === doc.activeLayerId);
		// The canvas can be cropped. The fixture clicks the visible art center,
		// which need not be the document center. These strokes paint exactly one pixel.
		const frames = doc.frames.map((frame) => {
			const cel = layer?.kind === 'pixel' && layer.cels.find((c) => c.frameId === frame.id);
			const paintedPixels = [];
			if (cel) {
				const { pixels } = cel;
				for (let i = 0; i < pixels.length; i += 4) {
					if (pixels[i + 3] > 0) {
						paintedPixels.push({ r: pixels[i], g: pixels[i + 1], b: pixels[i + 2], a: pixels[i + 3] });
					}
				}
			}
			return {
				isActive: frame.id === doc.activeFrameId,
				durationMs: frame.durationMs,
				paintedPixels: cel ? paintedPixels : null
			};
		});

		const windows = workspace.displayStates?.[id]
			?.filter((state) => state.visible)
			.map((state) => ({
				filename: workspace.references?.[id]?.find((ref) => ref.id === state.refId)?.filename,
				x: Math.round(state.x),
				y: Math.round(state.y)
			}));
		return {
			frames,
			windows,
			showOnionSkin: workspace.viewports[id]?.showOnionSkin,
			pixelPerfect: workspace.sharedState.pixelPerfect
		};
	} finally {
		db.close();
	}
}
