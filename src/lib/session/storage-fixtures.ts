import { openDB } from 'idb';
import { Blob as NativeBlob } from 'node:buffer';
import { beforeEach, afterEach, vi, expect } from 'vitest';
import type { TabSnapshot } from '$lib/canvas/workspace-snapshot';
import type {
	DocumentRecord,
	WorkspaceRecord,
	FlatLayer,
	PixelLayerRecord,
	ReferenceLayerRecord
} from './session-storage-types';
import { SessionStorage } from './session-storage';

export function writeLayout(storage: SessionStorage, workspace: WorkspaceRecord) {
	return storage.writeSession(workspace, [], new Date());
}

/** Submit real drawing and source writes. Retention is a separate user action. */
export async function seedDrawing(storage: SessionStorage, doc: DocumentRecord) {
	const workspace = (await storage.getWorkspace()) ?? {
		id: 'current',
		tabOrder: [],
		activeTabIndex: 0,
		sharedState: {
			activeTool: 'pencil',
			foregroundColor: { r: 0, g: 0, b: 0, a: 255 },
			backgroundColor: { r: 255, g: 255, b: 255, a: 255 },
			recentColors: []
		},
		viewports: {}
	};
	doc = {
		...doc,
		layers: [...doc.layers].sort(
			(a, b) => Number(b.kind === 'reference') - Number(a.kind === 'reference')
		)
	};
	const reference = doc.layers.find((layer) => layer.kind === 'reference');
	const pending = reference && {
		documentId: doc.id,
		layerId: reference.id,
		importId: crypto.randomUUID(),
		eligible: () => true
	};
	await storage.writeSession(
		{ ...workspace, tabOrder: [...new Set([...workspace.tabOrder, doc.id])] },
		[doc],
		doc.updatedAt,
		pending
	);
	if (doc.saved) await storage.updateDocument(doc.id, (current) => ({ ...current, saved: true }));
}

// fake-indexeddb uses Node structuredClone. happy-dom's Blob loses its
// prototype (including size) during that clone, unlike a browser's Blob.
export function useCloneableBlobs() {
	beforeEach(() => {
		vi.stubGlobal('Blob', NativeBlob);
	});
	afterEach(() => {
		vi.unstubAllGlobals();
	});
}

export function initialBlank(tab: TabSnapshot): TabSnapshot {
	return {
		...tab,
		untitledNumber: 1,
		automaticLayerNames: { [tab.activeLayerId]: { kind: 'pixel', number: 1 } }
	};
}

export async function expectClosedBlank(storage: SessionStorage, id: string) {
	expect((await storage.getWorkspace())!.tabOrder).not.toContain(id);
	const inspector = await SessionStorage.open();
	try {
		expect((await inspector.restore()).docs.has(id)).toBe(false);
	} finally {
		inspector.close();
	}
	expect(await storage.getAllSavedDocuments()).toEqual([]);
	expect(await storage.review()).toEqual([]);
	const stored = await storage.getDocument(id);
	expect(stored?.saved).toBe(false);
	const layer = stored?.layers[0];
	expect(layer?.kind === 'pixel' && layer.cels[0].pixels).toEqual(new Uint8Array(16 * 16 * 4));
}

// Inject malformed data at the disk boundary. Keep the real opening,
// writer, retention and record key.
export async function corruptHead(id: string, fields: object) {
	const raw = await openDB('dotorixel-studio');
	try {
		const tx = raw.transaction('documents', 'readwrite');
		const rows = await tx.store.getAll();

		const index = rows.findLastIndex((row) => row.id === id);
		expect(index).toBeGreaterThanOrEqual(0);
		await tx.store.put({ ...rows[index], ...fields });
		await tx.done;
	} finally {
		raw.close();
	}
}

export type SingleFrame = Omit<
	DocumentRecord,
	'schemaVersion' | 'layers' | 'frames' | 'activeFrameId' | 'marquee'
> & {
	layers: (FlatLayer | PixelLayerRecord | ReferenceLayerRecord)[];
	marquee?: DocumentRecord['marquee'];
};
export function oneFrame(doc: SingleFrame): DocumentRecord {
	const frameId = crypto.randomUUID();
	return {
		...doc,
		schemaVersion: 1,
		marquee: doc.marquee ?? null,
		frames: [{ id: frameId, durationMs: 100 }],
		activeFrameId: frameId,
		layers: doc.layers
			.map((layer) => {
				if ('kind' in layer && layer.kind === 'reference') return layer;
				const { pixels, ...meta } = layer;
				return { ...meta, kind: 'pixel' as const, cels: [{ frameId, pixels }] };
			})
			.sort((a, b) => Number(b.kind === 'reference') - Number(a.kind === 'reference'))
	};
}
