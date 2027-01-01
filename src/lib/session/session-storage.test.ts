// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { corruptHead, seedDrawing, writeLayout, useCloneableBlobs } from './storage-fixtures';
import { openDB } from 'idb';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { SessionPersistence } from './session-persistence';
import { SessionStorage } from './session-storage';
import {
	celPixelsForFrame,
	DEFAULT_FRAME_DURATION_MS,
	type DocumentRecord,
	type WorkspaceRecord
} from './session-storage-types';
import { oneFrame, type SingleFrame } from './storage-fixtures';

function makeDrawing(overrides: Partial<SingleFrame> = {}): DocumentRecord {
	const layerId = crypto.randomUUID();
	const merged: SingleFrame = {
		id: 'doc-1',
		name: 'Untitled 1',
		width: 1,
		height: 1,
		layers: [
			{
				id: layerId,
				name: 'Layer 1',
				pixels: new Uint8Array([0, 0, 0, 255]),
				visible: true,
				opacity: 1
			}
		],
		activeLayerId: layerId,
		nextLayerNumber: 2,
		timelinePanelCollapsed: false,
		saved: false,
		createdAt: new Date(),
		updatedAt: new Date(),
		...overrides
	};
	if (overrides.layers && !overrides.activeLayerId) {
		merged.activeLayerId = overrides.layers[0].id;
	}
	return oneFrame(merged);
}

function expectPixelLayer(layer: DocumentRecord['layers'][number]) {
	expect(layer.kind).toBe('pixel');
	if (layer.kind !== 'pixel') throw new Error('Expected Pixel Layer');
	return layer;
}

/** Pixels of a retrieved document's pixel layer at its active frame. */
function activeCelPixels(doc: DocumentRecord, layerIndex: number): Uint8Array {
	return celPixelsForFrame(expectPixelLayer(doc.layers[layerIndex]), doc.activeFrameId);
}

describe('SessionStorage', () => {
	useCloneableBlobs();
	let storage: SessionStorage;

	beforeEach(async () => {
		storage = await SessionStorage.open();
	});

	afterEach(() => {
		storage.close();
		indexedDB.deleteDatabase('dotorixel-studio');
	});

	describe('document CRUD', () => {
		it('returns undefined for a non-existent document', async () => {
			const result = await storage.getDocument('non-existent');

			expect(result).toBeUndefined();
		});

		it('deletes a document', async () => {
			const doc = makeDrawing({ id: 'doc-del', name: 'To delete' });
			await seedDrawing(storage, doc);

			await storage.deleteDocument('doc-del');
			const result = await storage.getDocument('doc-del');

			expect(result).toBeUndefined();
		});

		it('stores and retrieves a document with pixel data', async () => {
			const pixels = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255]);
			const layerId = crypto.randomUUID();
			const doc = oneFrame({
				id: 'doc-1',
				name: 'Untitled 1',
				width: 2,
				height: 1,
				layers: [{ id: layerId, name: 'Layer 1', pixels, visible: true, opacity: 1 }],
				activeLayerId: layerId,
				nextLayerNumber: 2,
				timelinePanelCollapsed: false,
				saved: false,
				createdAt: new Date('2026-04-06T00:00:00Z'),
				updatedAt: new Date('2026-04-06T00:00:00Z')
			});

			await seedDrawing(storage, doc);
			const retrieved = await storage.getDocument('doc-1');

			expect(retrieved).toBeDefined();
			expect(retrieved!.id).toBe('doc-1');
			expect(retrieved!.name).toBe('Untitled 1');
			expect(retrieved!.width).toBe(2);
			expect(retrieved!.height).toBe(1);
			expect(activeCelPixels(retrieved!, 0)).toEqual(pixels);
			expect(retrieved!.createdAt).toEqual(new Date('2026-04-06T00:00:00Z'));
		});

		it('round-trips saved and schemaVersion fields', async () => {
			const doc = makeDrawing({ id: 'doc-v3', name: 'Versioned', saved: true });
			await seedDrawing(storage, doc);
			const retrieved = await storage.getDocument('doc-v3');

			expect(retrieved).toBeDefined();
			expect(retrieved!.schemaVersion).toBe(1);
			expect(retrieved!.marquee).toBeNull();
			expect(retrieved!.saved).toBe(true);
		});
	});

	describe('single-frame document CRUD', () => {
		it('round-trips a multi-layer single-frame document preserving order, metadata, and active pointer', async () => {
			const bottomId = crypto.randomUUID();
			const middleId = crypto.randomUUID();
			const topId = crypto.randomUUID();
			const bottomPixels = new Uint8Array(2 * 2 * 4);
			bottomPixels[0] = 255;
			bottomPixels[3] = 255;
			const middlePixels = new Uint8Array(2 * 2 * 4);
			middlePixels[5] = 200;
			middlePixels[7] = 255;
			const topPixels = new Uint8Array(2 * 2 * 4);
			topPixels[10] = 50;
			topPixels[11] = 255;

			const doc: SingleFrame = {
				id: 'doc-multi',
				name: 'Multi-layer',
				width: 2,
				height: 2,
				layers: [
					{ id: bottomId, name: 'Bottom', pixels: bottomPixels, visible: true, opacity: 1 },
					{ id: middleId, name: 'Middle', pixels: middlePixels, visible: false, opacity: 0.5 },
					{ id: topId, name: 'Top', pixels: topPixels, visible: true, opacity: 0.75 }
				],
				activeLayerId: middleId,
				nextLayerNumber: 4,
				timelinePanelCollapsed: true,
				saved: true,
				createdAt: new Date('2026-05-02T00:00:00Z'),
				updatedAt: new Date('2026-05-02T00:00:00Z')
			};

			await seedDrawing(storage, oneFrame(doc));
			const retrieved = await storage.getDocument('doc-multi');

			expect(retrieved).toBeDefined();
			expect(retrieved!.layers).toHaveLength(3);
			expect(retrieved!.layers.map((l) => l.id)).toEqual([bottomId, middleId, topId]);
			expect(retrieved!.layers.map((l) => l.name)).toEqual(['Bottom', 'Middle', 'Top']);
			expect(retrieved!.layers.map((l) => l.visible)).toEqual([true, false, true]);
			expect(retrieved!.layers.map((l) => l.opacity)).toEqual([1, 0.5, 0.75]);
			expect(activeCelPixels(retrieved!, 0)).toEqual(bottomPixels);
			expect(activeCelPixels(retrieved!, 1)).toEqual(middlePixels);
			expect(activeCelPixels(retrieved!, 2)).toEqual(topPixels);
			expect(retrieved!.activeLayerId).toBe(middleId);
			expect(retrieved!.nextLayerNumber).toBe(4);
			expect(retrieved!.timelinePanelCollapsed).toBe(true);
		});

		it('round-trips a single-layer single-frame document with multi-layer fields intact', async () => {
			const layerId = crypto.randomUUID();
			const pixels = new Uint8Array(2 * 2 * 4);
			pixels[0] = 255;
			pixels[3] = 255;
			const doc: SingleFrame = {
				id: 'doc-v3',
				name: 'single-frame doc',
				width: 2,
				height: 2,
				layers: [{ id: layerId, name: 'Layer 1', pixels, visible: true, opacity: 1 }],
				activeLayerId: layerId,
				nextLayerNumber: 2,
				timelinePanelCollapsed: false,
				saved: false,
				createdAt: new Date('2026-05-01T00:00:00Z'),
				updatedAt: new Date('2026-05-01T00:00:00Z')
			};

			await seedDrawing(storage, oneFrame(doc));
			const retrieved = await storage.getDocument('doc-v3');

			expect(retrieved).toBeDefined();
			expect(retrieved!.schemaVersion).toBe(1);
			expect(retrieved!.marquee).toBeNull();
			expect(retrieved!.layers[0].kind).toBe('pixel');
			expect(retrieved!.id).toBe('doc-v3');
			expect(retrieved!.width).toBe(2);
			expect(retrieved!.height).toBe(2);
			expect(retrieved!.layers).toHaveLength(1);
			const layer = expectPixelLayer(retrieved!.layers[0]);
			expect(layer.id).toBe(layerId);
			expect(layer.name).toBe('Layer 1');
			expect(activeCelPixels(retrieved!, 0)).toEqual(pixels);
			expect(layer.visible).toBe(true);
			expect(layer.opacity).toBe(1);
			expect(retrieved!.activeLayerId).toBe(layerId);
			expect(retrieved!.nextLayerNumber).toBe(2);
			expect(retrieved!.timelinePanelCollapsed).toBe(false);
		});
	});

	describe('Frame persistence', () => {
		it('round-trips a multi-frame document preserving per-cel pixels, the active frame, and each frame’s duration', async () => {
			const frameA = crypto.randomUUID();
			const frameB = crypto.randomUUID();
			const layer1 = crypto.randomUUID();
			const layer2 = crypto.randomUUID();
			// Distinct buffers so a frame/layer mixup is caught.
			const l1a = new Uint8Array([1, 0, 0, 255]);
			const l1b = new Uint8Array([2, 0, 0, 255]);
			const l2a = new Uint8Array([0, 3, 0, 255]);
			const l2b = new Uint8Array([0, 4, 0, 255]);
			const doc: DocumentRecord = {
				schemaVersion: 1,
				id: 'doc-frames',
				name: 'Animated',
				width: 1,
				height: 1,
				marquee: null,
				frames: [
					{ id: frameA, durationMs: 250 },
					{ id: frameB, durationMs: 500 }
				],
				activeFrameId: frameB,
				layers: [
					{
						kind: 'pixel',
						id: layer1,
						name: 'Layer 1',
						cels: [
							{ frameId: frameA, pixels: l1a },
							{ frameId: frameB, pixels: l1b }
						],
						visible: true,
						opacity: 1
					},
					{
						kind: 'pixel',
						id: layer2,
						name: 'Layer 2',
						cels: [
							{ frameId: frameA, pixels: l2a },
							{ frameId: frameB, pixels: l2b }
						],
						visible: true,
						opacity: 1
					}
				],
				activeLayerId: layer2,
				nextLayerNumber: 3,
				timelinePanelCollapsed: false,
				saved: true,
				createdAt: new Date('2026-06-10T00:00:00Z'),
				updatedAt: new Date('2026-06-11T00:00:00Z')
			};

			await seedDrawing(storage, doc);
			const retrieved = await storage.getDocument('doc-frames');

			expect(retrieved).toBeDefined();
			expect(retrieved!.schemaVersion).toBe(1);
			expect(retrieved!.frames).toEqual([
				{ id: frameA, durationMs: 250 },
				{ id: frameB, durationMs: 500 }
			]);
			expect(retrieved!.activeFrameId).toBe(frameB);
			expect(expectPixelLayer(retrieved!.layers[0]).cels).toEqual([
				{ frameId: frameA, pixels: l1a },
				{ frameId: frameB, pixels: l1b }
			]);
			expect(expectPixelLayer(retrieved!.layers[1]).cels).toEqual([
				{ frameId: frameA, pixels: l2a },
				{ frameId: frameB, pixels: l2b }
			]);
		});
	});

	describe('getAllSavedDocuments', () => {
		it('returns only saved documents, sorted by updatedAt descending', async () => {
			const savedOldPixels = new Uint8Array(8 * 8 * 4);
			const savedNewPixels = new Uint8Array(16 * 16 * 4);
			const savedOld = makeDrawing({
				id: 'saved-old',
				name: 'Old saved',
				width: 8,
				height: 8,
				layers: [
					{
						id: crypto.randomUUID(),
						name: 'Layer 1',
						pixels: savedOldPixels,
						visible: true,
						opacity: 1
					}
				],
				saved: true,
				createdAt: new Date('2026-04-01'),
				updatedAt: new Date('2026-04-01')
			});
			const savedNew = makeDrawing({
				id: 'saved-new',
				name: 'New saved',
				width: 16,
				height: 16,
				layers: [
					{
						id: crypto.randomUUID(),
						name: 'Layer 1',
						pixels: savedNewPixels,
						visible: true,
						opacity: 1
					}
				],
				saved: true,
				createdAt: new Date('2026-04-05'),
				updatedAt: new Date('2026-04-05')
			});
			const unsaved = makeDrawing({
				id: 'unsaved',
				name: 'Untitled 1',
				width: 4,
				height: 4,
				layers: [
					{
						id: crypto.randomUUID(),
						name: 'Layer 1',
						pixels: new Uint8Array(4 * 4 * 4),
						visible: true,
						opacity: 1
					}
				],
				saved: false,
				createdAt: new Date('2026-04-03'),
				updatedAt: new Date('2026-04-03')
			});

			await seedDrawing(storage, savedOld);
			await seedDrawing(storage, unsaved);
			await seedDrawing(storage, savedNew);

			const result = await storage.getAllSavedDocuments();

			expect(result).toHaveLength(2);
			expect(result[0].id).toBe('saved-new');
			expect(result[1].id).toBe('saved-old');
			expect(result[0]).toEqual({
				id: 'saved-new',
				name: 'New saved',
				width: 16,
				height: 16,
				pixels: savedNewPixels,
				updatedAt: new Date('2026-04-05')
			});
		});

		it('returns the composite of visible layers as the thumbnail for a multi-layer single-frame doc', async () => {
			// 1x1 doc with two layers:
			//   bottom (red, opaque, visible) + top (blue, half-opaque, visible)
			//   expected composite at (0,0): top 50% over red → mix
			const bottomId = crypto.randomUUID();
			const topId = crypto.randomUUID();
			const bottomPixels = new Uint8Array([255, 0, 0, 255]);
			const topPixels = new Uint8Array([0, 0, 255, 255]);
			const doc: SingleFrame = {
				id: 'multi-saved',
				name: 'Multi saved',
				width: 1,
				height: 1,
				layers: [
					{ id: bottomId, name: 'Bottom', pixels: bottomPixels, visible: true, opacity: 1 },
					{ id: topId, name: 'Top', pixels: topPixels, visible: true, opacity: 0.5 }
				],
				activeLayerId: topId,
				nextLayerNumber: 3,
				timelinePanelCollapsed: false,
				saved: true,
				createdAt: new Date('2026-05-03'),
				updatedAt: new Date('2026-05-03')
			};
			await seedDrawing(storage, oneFrame(doc));

			const summaries = await storage.getAllSavedDocuments();

			expect(summaries).toHaveLength(1);
			// source-over with top.opacity=0.5 over red:
			//   src_alpha = 255 * 0.5 = 127.5 → 128 (rounded)
			//   out_R = 0 * 128/255 + 255 * (1 - 128/255) ≈ 127
			//   out_B = 255 * 128/255 + 0 ≈ 128
			const [r, g, b, a] = summaries[0].pixels;
			expect(r).toBeGreaterThan(100);
			expect(r).toBeLessThan(140);
			expect(g).toBe(0);
			expect(b).toBeGreaterThan(100);
			expect(b).toBeLessThan(140);
			expect(a).toBe(255);
		});

		it('skips hidden layers when building the thumbnail', async () => {
			const bottomId = crypto.randomUUID();
			const topId = crypto.randomUUID();
			const bottomPixels = new Uint8Array([255, 0, 0, 255]);
			const topPixels = new Uint8Array([0, 0, 255, 255]); // would overwrite if visible
			const doc: SingleFrame = {
				id: 'hidden-top',
				name: 'Hidden top',
				width: 1,
				height: 1,
				layers: [
					{ id: bottomId, name: 'Bottom', pixels: bottomPixels, visible: true, opacity: 1 },
					{ id: topId, name: 'Top', pixels: topPixels, visible: false, opacity: 1 }
				],
				activeLayerId: bottomId,
				nextLayerNumber: 3,
				timelinePanelCollapsed: false,
				saved: true,
				createdAt: new Date('2026-05-03'),
				updatedAt: new Date('2026-05-03')
			};
			await seedDrawing(storage, oneFrame(doc));

			const summaries = await storage.getAllSavedDocuments();

			expect(summaries[0].pixels).toEqual(bottomPixels);
		});

		it('excludes Reference Layers when building saved-work thumbnails', async () => {
			const pixelId = crypto.randomUUID();
			const referenceId = crypto.randomUUID();
			const frameId = crypto.randomUUID();
			const paintedPixels = new Uint8Array([255, 0, 0, 255]);
			await seedDrawing(storage, {
				schemaVersion: 1,
				id: 'reference-thumbnail',
				name: 'Reference thumbnail',
				width: 1,
				height: 1,
				frames: [{ id: frameId, durationMs: DEFAULT_FRAME_DURATION_MS }],
				activeFrameId: frameId,
				layers: [
					{
						kind: 'pixel',
						id: pixelId,
						name: 'Paint',
						cels: [{ frameId, pixels: paintedPixels }],
						visible: true,
						opacity: 1
					},
					{
						kind: 'reference',
						id: referenceId,
						name: 'Reference',
						visible: true,
						opacity: 1,
						sourceBlob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }),
						naturalWidth: 1,
						naturalHeight: 1,
						placement: { x: 0, y: 0, scale: 1 }
					}
				],
				activeLayerId: referenceId,
				nextLayerNumber: 2,
				timelinePanelCollapsed: false,
				saved: true,
				createdAt: new Date('2026-05-03'),
				updatedAt: new Date('2026-05-03'),
				marquee: null
			});

			const summaries = await storage.getAllSavedDocuments();

			expect(summaries).toHaveLength(1);
			expect(summaries[0].pixels).toEqual(paintedPixels);
		});

		it('returns empty array when no saved documents exist', async () => {
			const unsaved = makeDrawing({
				id: 'unsaved',
				name: 'Untitled 1',
				width: 1,
				height: 1,
				saved: false
			});
			await seedDrawing(storage, unsaved);

			const result = await storage.getAllSavedDocuments();

			expect(result).toEqual([]);
		});

		it('skips an unreadable record and still lists the valid saved documents', async () => {
			const valid = makeDrawing({ id: 'valid', name: 'Valid', saved: true });
			await seedDrawing(storage, valid);

			// A record left in a malformed transitional shape (schemaVersion 5 but
			// cel-based layers) must not break the whole saved-work browser.
			const corrupt = {
				schemaVersion: 5,
				id: 'corrupt',
				name: 'Corrupt',
				width: 1,
				height: 1,
				marquee: null,
				layers: [
					{
						kind: 'pixel',
						id: 'corrupt-layer',
						name: 'Layer 1',
						cels: [{ frameId: 'orphan-frame', pixels: new Uint8Array([0, 0, 0, 255]) }],
						visible: true,
						opacity: 1
					}
				],
				activeLayerId: 'corrupt-layer',
				nextLayerNumber: 2,
				timelinePanelCollapsed: false,
				saved: true,
				createdAt: new Date('2026-06-01'),
				updatedAt: new Date('2026-06-02')
			};
			await seedDrawing(storage, makeDrawing({ id: corrupt.id, saved: true }));
			await corruptHead(corrupt.id, corrupt);

			const summaries = await storage.getAllSavedDocuments();

			expect(summaries.map((s) => s.id)).toEqual(['valid']);
			const ws = (await storage.getWorkspace())!;
			await writeLayout(storage, { ...ws, tabOrder: [valid.id] });
			storage.close();
			storage = await SessionStorage.open();
			expect((await storage.inventory()).unavailable.map((item) => item.name)).toEqual(['Corrupt']);
		});
	});

	describe('writeSession', () => {
		const NOW = new Date('2026-06-03');

		function workspaceWithTabs(tabOrder: string[]): WorkspaceRecord {
			return {
				id: 'current',
				tabOrder,
				activeTabIndex: 0,
				sharedState: {
					activeTool: 'pencil',
					foregroundColor: { r: 0, g: 0, b: 0, a: 255 },
					backgroundColor: { r: 255, g: 255, b: 255, a: 255 },
					recentColors: []
				},
				viewports: {}
			};
		}

		it.each([1, 2, 3, 4, 5, 6, 7])(
			'leaves an open v%i database and its bytes untouched',
			async (version) => {
				const legacy = await openDB('dotorixel', version, {
					upgrade(db) {
						db.createObjectStore('documents');
					}
				});
				const old = {
					id: 'retained',
					schemaVersion: version,
					pixels: new Uint8Array([9, 8, 7, 6])
				};
				try {
					await legacy.put('documents', old, 'retained');
					const fresh = await SessionStorage.open();
					try {
						expect(await fresh.getWorkspace()).toBeUndefined();
						expect(await fresh.getAllSavedDocuments()).toEqual([]);
						expect(await fresh.getDocument('retained')).toBeUndefined();
						await seedDrawing(fresh, makeDrawing({ id: 'retained', name: 'New' }));
						expect(await legacy.get('documents', 'retained')).toEqual(old);
						expect(legacy.version).toBe(version);
					} finally {
						fresh.close();
					}
				} finally {
					legacy.close();
					indexedDB.deleteDatabase('dotorixel');
				}
			}
		);

		it.each(['null part', 'empty part', 'invalid key'])(
			'isolates a damaged Cel with %s and reopens its sibling',
			async (fault) => {
				const damaged = makeDrawing({ id: 'bad', width: 128, height: 128 });
				expectPixelLayer(damaged.layers[0]).cels[0].pixels = new Uint8Array(128 * 128 * 4);
				const healthy = makeDrawing({ id: 'good' });
				await storage.writeSession(workspaceWithTabs(['bad', 'good']), [damaged, healthy], NOW);
				const disk = await openDB('dotorixel-studio');
				try {
					const row = (await disk.getAll('documents')).find((v) => v.id === 'bad');
					const cel = row.layers[0].cels[0];
					expect(cel.parts).toHaveLength(1);
					if (fault === 'invalid key') cel.key = {};
					else cel.parts[0] = fault === 'null part' ? null : '';
					await disk.put('documents', row);
					storage.close();
					storage = await SessionStorage.open();
					await expect(storage.restore()).rejects.toThrow();
					const restored = await storage.restore(true);
					expect([...restored.docs.keys()]).toEqual(['good']);
					expect(restored.docs.get('good')!.layers).toEqual(healthy.layers);
					await expect(storage.getDocument('bad')).rejects.toThrow('Invalid Cel parts');
					expect((await storage.inventory()).unavailable).toEqual([{ token: row.token, name: row.name }]);
					await storage.writeSession(workspaceWithTabs(['good']), [], NOW);
					expect(await disk.get('documents', row.token)).toEqual(row);
					storage.close();
					storage = await SessionStorage.open();
					expect((await storage.restore(true)).docs.get('good')!.layers).toEqual(healthy.layers);
				} finally {
					disk.close();
				}
			}
		);

		it('round-trips a 256px Cel in bounded records and detects a missing middle part', async () => {
			const doc = makeDrawing({ width: 256, height: 256 });
			const pixels = Uint8Array.from(
				{ length: 256 * 256 * 4 },
				(_, i) => (i * 13 + (i >> 10)) % 256
			);
			expectPixelLayer(doc.layers[0]).cels[0].pixels = pixels;
			await seedDrawing(storage, doc);
			const disk = await openDB('dotorixel-studio');
			try {
				const parts = await disk.getAll('cels');
				expect(parts).toHaveLength(6);
				expect(parts.every((part) => part.pixels.buffer.byteLength <= 48 * 1024)).toBe(true);
				const saved = activeCelPixels((await storage.getDocument(doc.id))!, 0);
				expect(saved.length).toBe(pixels.length);
				expect(saved.every((value, i) => value === pixels[i])).toBe(true);
				const [manifest] = await disk.getAll('documents');
				await disk.delete('cels', [manifest.life, manifest.layers[0].cels[0].parts[2]]);
				await expect(storage.restore()).rejects.toThrow('Cel');
				expect(await disk.count('cels')).toBe(5);
			} finally {
				disk.close();
			}
		});

		it('keeps an untracked writer base when a later window can query locks', async () => {
			vi.stubGlobal('navigator', {});
			const original = await SessionStorage.open();
			const doc = makeDrawing();
			const ws = workspaceWithTabs([doc.id]);
			const disk = await openDB('dotorixel-studio');
			try {
				await original.writeSession(ws, [doc], NOW);
				const [first] = await disk.getAll('versions');
				let held: string;
				vi.stubGlobal('navigator', { locks: {
					request(name: string, run: () => Promise<void>) {
						held = name;
						return run();
					},
					async query() { return { held: [{ name: held }] }; }
				} });
				storage.close();
				storage = await SessionStorage.open();
				const live = (await storage.restore()).docs.get(doc.id)!;
				activeCelPixels(live, 0)[0] = 11;
				await storage.writeSession(ws, [live], NOW);
				expect(await disk.get('documents', first.token)).toBeDefined();
				original.close();
				await storage.writeSession(ws, [], NOW);
				expect(await disk.get('documents', first.token)).toBeUndefined();
			} finally {
				original.close();
				disk.close();
			}
		});

		it('keeps gallery bytes while a peer still uses a closed opening', async () => {
			const doc = makeDrawing();
			const ws = workspaceWithTabs([doc.id]);
			ws.references = { [doc.id]: [{
				id: 'photo', filename: 'photo.png', blob: new Blob(['photo']),
				thumbnail: new Blob(['thumb']), byteSize: 5, mimeType: 'image/png',
				naturalWidth: 1, naturalHeight: 1, addedAt: NOW
			}] };
			await storage.writeSession(ws, [doc], NOW);
			const peer = await SessionStorage.open();
			try {
				const { workspace, docs } = await peer.restore();
				await storage.writeSession(workspaceWithTabs([]), [], NOW);
				storage.close();
				const live = docs.get(doc.id)!;
				activeCelPixels(live, 0)[0] = 77;
				await peer.writeSession(workspace!, [live], NOW);
				const disk = await openDB('dotorixel-studio');
				try {
					const [version] = await disk.getAll('versions');
					const gallery = await disk.get('workspace', ['gallery', version.life]);
					expect(gallery?.ids).toEqual(['photo']);
					const image = await disk.get('workspace', ['image', version.life, 'photo']);
					expect(await image.value.blob.text()).toBe('photo');
				} finally {
					disk.close();
				}
				await peer.writeSession(workspaceWithTabs([]), [], NOW);
				await peer.writeSession(workspace!, [live], NOW);
				peer.close();
				storage = await SessionStorage.open();
				const restored = await storage.restore();
				expect(activeCelPixels(restored.docs.get(doc.id)!, 0)[0]).toBe(77);
				const gallery = restored.workspace!.references![doc.id];
				expect(gallery?.map((img) => img.id)).toEqual(['photo']);
				expect(await gallery[0].blob.text()).toBe('photo');
			} finally {
				peer.close();
			}
		});

		it('keeps gallery order after removal and addition without rewriting unchanged media', async () => {
			const doc = makeDrawing();
			const ws = workspaceWithTabs([doc.id]);
			const image = (id: string) => ({
				id,
				filename: id,
				blob: new Blob([id]),
				thumbnail: new Blob([id]),
				byteSize: 1,
				mimeType: 'image/png',
				naturalWidth: 1,
				naturalHeight: 1,
				addedAt: NOW
			});
			ws.references = { [doc.id]: [image('x'), image('z')] };
			ws.sharedState.selectionClipboard = { width: 1, height: 1, pixels: new Uint8Array(4) };
			await storage.writeSession(ws, [doc], NOW);
			const put = vi.spyOn(IDBObjectStore.prototype, 'put');
			try {
				ws.references[doc.id] = [image('z'), image('a')];
				await writeLayout(storage, ws);
				await writeLayout(storage, ws);
				const values = put.mock.calls.map(([value]) => value);
				expect(values.filter((v) => v.id === 'clipboard')).toHaveLength(0);
				expect(values.filter((v) => v.id?.[0] === 'image').map((v) => v.value.id)).toEqual(['a']);
				expect((await storage.getWorkspace())?.references?.[doc.id].map((r) => r.id)).toEqual([
					'z',
					'a'
				]);
			} finally {
				put.mockRestore();
			}
		});

		it('writes only changed Cels and retains a stale peer base through collection', async () => {
			const doc = makeDrawing();
			const paint = expectPixelLayer(doc.layers[0]);
			const other = crypto.randomUUID();
			doc.frames.push({ id: other, durationMs: 250 });
			paint.cels.push({ frameId: other, pixels: new Uint8Array([1, 2, 3, 255]) });
			const ws = workspaceWithTabs([doc.id]);
			await storage.writeSession(ws, [doc], NOW);
			const reader = await SessionStorage.open();
			const raw = await openDB('dotorixel-studio');
			try {
				const stale = (await reader.restore()).docs.get(doc.id)!;
				const add = vi.spyOn(IDBObjectStore.prototype, 'add');
				try {
					for (let i = 1; i <= 20; i++) {
						paint.cels[0].pixels[0] = i;
						await storage.writeSession(ws, [doc], NOW);
					}
					expect(
						add.mock.contexts.filter(
							(store) => store instanceof IDBObjectStore && store.name === 'cels'
						)
					).toHaveLength(20);
				} finally {
					add.mockRestore();
				}
				expect(await raw.count('cels')).toBeLessThanOrEqual(4);
				expect(await raw.count('documents')).toBeLessThanOrEqual(3);
				expect(await raw.count('actions')).toBeLessThanOrEqual(2);
				expectPixelLayer(stale.layers[0]).cels[1].pixels[0] = 98;
				await reader.writeSession(ws, [stale], NOW);
				expect(activeCelPixels((await storage.getDocument(doc.id))!, 0)[0]).toBe(20);
				const [fork] = await reader.review();
				expect(activeCelPixels(fork.other, 0)[0]).toBe(0);
				expect(expectPixelLayer(fork.other.layers[0]).cels[1].pixels[0]).toBe(98);
				const [first, second] = await Promise.all([
					storage.recover(fork, 'Copy'),
					reader.recover(fork, 'Copy')
				]);
				expect(first.id).toBe(second.id);
				expect(await storage.getAllSavedDocuments()).toHaveLength(1);
				expect(await reader.review()).toEqual([]);
			} finally {
				reader.close();
				raw.close();
			}
		});

		it('restores open tabs without reading a saved drawing outside the strip', async () => {
			const closed = makeDrawing({ id: 'closed', saved: true });
			await seedDrawing(storage, closed);
			await storage.writeSession(workspaceWithTabs(['open']), [makeDrawing({ id: 'open' })], NOW);
			const get = vi.spyOn(IDBObjectStore.prototype, 'get');
			const all = vi.spyOn(IDBObjectStore.prototype, 'getAll');
			try {
				expect([...(await storage.restore()).docs.keys()]).toEqual(['open']);
				expect(
					get.mock.contexts.filter(
						(store) => store instanceof IDBObjectStore && store.name === 'cels'
					)
				).toHaveLength(1);
				expect(
					all.mock.contexts.filter(
						(store) =>
							store instanceof IDBObjectStore &&
							['documents', 'cels', 'originals'].includes(store.name)
					)
				).toHaveLength(0);
			} finally {
				get.mockRestore();
				all.mockRestore();
			}
		});

		it('lists a healthy branch even when the accepted Cel is missing and verifies a copy before cleanup', async () => {
			const doc = makeDrawing();
			const ws = workspaceWithTabs([doc.id]);
			await storage.writeSession(ws, [doc], NOW);
			const peer = await SessionStorage.open();
			const disk = await openDB('dotorixel-studio');
			try {
				const stale = (await peer.restore()).docs.get(doc.id)!;
				activeCelPixels(doc, 0)[0] = 11;
				await storage.writeSession(ws, [doc], NOW);
				activeCelPixels(stale, 0)[0] = 22;
				await peer.writeSession(ws, [stale], NOW);
				const [branch] = await peer.review();
				const accepted = await disk.get('documents', branch.peer!);
				await disk.delete('cels', [accepted.life, accepted.layers[0].cels[0].key]);
				storage.close();
				storage = await SessionStorage.open();
				const inventory = await storage.inventory();
				expect(inventory.unavailable.map((i) => i.token)).toEqual([branch.peer]);
				expect(activeCelPixels(inventory.items[0].other, 0)[0]).toBe(22);
				await expect(
					storage.recover(branch, 'Denied', async () => {
						throw Error('bad PNG');
					})
				).rejects.toThrow('bad PNG');
				expect(await disk.count('decisions')).toBe(0);
				await expect(
					storage.recover(branch, 'Copy', async (copy) => {
						if (copy.id !== doc.id) throw Error('interrupted');
					})
				).rejects.toThrow('interrupted');
				peer.close();
				await storage.writeSession(workspaceWithTabs([]), [], NOW);
				expect((await storage.review())[0].token).toBe(branch.token);
				expect(await disk.get('documents', branch.token)).toBeDefined();
				const copy = await storage.recover(branch, 'Copy', async () => {});
				expect(activeCelPixels(copy, 0)[0]).toBe(22);
				expect(await disk.count('keep')).toBe(1);
			} finally {
				peer.close();
				disk.close();
			}
		});

		it.each(['edit', 'delete'])(
			'retries an interrupted copy after a destination %s without consuming the source',
			async (change) => {
				const doc = makeDrawing();
				const ws = workspaceWithTabs([doc.id]);
				await storage.writeSession(ws, [doc], NOW);
				const peer = await SessionStorage.open();
				const disk = await openDB('dotorixel-studio');
				try {
					const stale = (await peer.restore()).docs.get(doc.id)!;
					activeCelPixels(doc, 0)[0] = 11;
					await storage.writeSession(ws, [doc], NOW);
					activeCelPixels(stale, 0)[0] = 22;
					await peer.writeSession(ws, [stale], NOW);
					const [item] = await peer.review();
					let firstId = '';
					await expect(peer.recover(item, 'First', async (copy) => {
						if (copy.id === doc.id) return;
						firstId = copy.id;
						expect(activeCelPixels(copy, 0)[0]).toBe(22);
						peer.close();
						throw Error('Interrupted before confirmation');
					})).rejects.toThrow('Interrupted before confirmation');
					const original = await disk.get('decisions', item.token);
					expect(original.verified).toBe(false);
					const destination = (await disk.getAll('versions')).find((v) => v.id === firstId);
					expect(destination.life).toBe(original.destination);
					storage.close();
					storage = await SessionStorage.open();
					const { workspace, docs } = await storage.restore();
					const first = docs.get(firstId)!;
					expect(activeCelPixels(first, 0)[0]).toBe(22);
					if (change === 'edit') {
						activeCelPixels(first, 0)[0] = 33;
						await storage.writeSession(workspace!, [first], NOW);
					} else {
						await storage.writeSession(ws, [], NOW);
						await storage.deleteDocument(firstId);
					}
					await storage.writeSession((await storage.getWorkspace())!, [], NOW);
					const [remaining] = await storage.review();
					expect(remaining.token).toBe(item.token);
					const copy = await storage.recover(remaining, 'Fresh', async (version) => {
						if (version.id !== doc.id) {
							expect(await disk.get('documents', item.token)).toBeDefined();
							expect((await disk.get('decisions', item.token)).verified).toBe(false);
						}
					});
					expect(copy.id).not.toBe(firstId);
					expect(activeCelPixels(copy, 0)[0]).toBe(22);
					const confirmed = await disk.get('decisions', item.token);
					expect(confirmed.verified).toBe(true);
					expect(confirmed.destinationToken).not.toBe(destination.token);
					expect(original.destinationToken).toBe(destination.token);
					expect((await disk.get('documents', confirmed.destinationToken)).id).toBe(copy.id);
					storage.close();
					storage = await SessionStorage.open();
					await storage.restore();
					await storage.writeSession((await storage.getWorkspace())!, [], NOW);
					expect(await storage.review()).toEqual([]);
					expect(activeCelPixels((await storage.getDocument(copy.id))!, 0)[0]).toBe(22);
					const prior = await storage.getDocument(firstId);
					if (change === 'edit') expect(activeCelPixels(prior!, 0)[0]).toBe(33);
					else expect(prior).toBeUndefined();
					expect(activeCelPixels((await storage.getDocument(doc.id))!, 0)[0]).toBe(11);
				} finally {
					peer.close();
					disk.close();
				}
			}
		);

		it('refuses an unknown required storage feature without changing the workspace', async () => {
			await seedDrawing(storage, makeDrawing());
			const disk = await openDB('dotorixel-studio');
			try {
				const current = await disk.get('workspace', 'current');
				current.format.required.push('future');
				await disk.put('workspace', current);
				await expect(SessionStorage.open()).rejects.toThrow();
				expect(await disk.get('workspace', 'current')).toEqual(current);
			} finally {
				disk.close();
			}
		});

		it('blocks stale copy decisions and never overwrites the other writer on a later edit', async () => {
			const doc = makeDrawing();
			const ws = workspaceWithTabs([doc.id]);
			await storage.writeSession(ws, [doc], NOW);
			const peer = await SessionStorage.open();
			try {
				const other = (await peer.restore()).docs.get(doc.id)!;
				activeCelPixels(doc, 0)[0] = 11;
				await storage.writeSession(ws, [doc], NOW);
				activeCelPixels(other, 0)[0] = 12;
				await peer.writeSession(ws, [other], NOW);
				const [pin] = await peer.review();
				activeCelPixels(doc, 0)[0] = 13;
				await storage.writeSession(ws, [doc], NOW);
				await expect(peer.recover(pin, 'Stale')).rejects.toThrow('Changed');
				activeCelPixels(other, 0)[0] = 14;
				await peer.writeSession(ws, [other], NOW);
				const items = await storage.review();
				expect(items).toHaveLength(1);
				expect(activeCelPixels(items[0].accepted!, 0)[0]).toBe(13);
				expect(activeCelPixels(items[0].other, 0)[0]).toBe(14);
			} finally {
				peer.close();
			}
		});
		it('does not fork a stale reference import when only a viewport changed before exit', async () => {
			const original = makeDrawing();
			const ws = workspaceWithTabs([original.id]);
			await storage.writeSession(ws, [original], NOW);
			const pending = {
				documentId: original.id,
				layerId: 'blue',
				eligible: () => true,
				importId: crypto.randomUUID()
			};
			const candidate: DocumentRecord = {
				...original,
				activeLayerId: 'blue',
				layers: [
					{
						kind: 'reference',
						id: 'blue',
						name: 'blue.png',
						visible: true,
						opacity: 1,
						naturalWidth: 1,
						naturalHeight: 1,
						sourceBlob: new Blob(['blue']),
						placement: { x: 0, y: 0, scale: 1 }
					},
					...original.layers
				]
			};
			await storage.writeSession(ws, [candidate], NOW, pending);
			const peer = await SessionStorage.open();
			try {
				const other = (await peer.restore()).docs.get(original.id)!;
				activeCelPixels(other, 1)[0] = 63;
				await peer.writeSession(ws, [other], NOW);
				await storage.writeSession(ws, [original], NOW, pending);
				expect(await storage.review()).toEqual([]);
				expect(activeCelPixels((await storage.getDocument(original.id))!, 1)[0]).toBe(63);
				activeCelPixels(original, 0)[0] = 78;
				await storage.writeSession(ws, [original], NOW, pending);
				const [fork] = await peer.review();
				expect(fork.other.layers[0].name).toBe('blue.png');
				expect(activeCelPixels(fork.other, 1)[0]).toBe(78);
				expect(activeCelPixels(fork.accepted!, 1)[0]).toBe(63);
			} finally {
				peer.close();
			}
		});

		it.each(['source', 'receipt', 'both'])(
			'does not silently substitute an older reference when committed %s disappears',
			async (damage) => {
				const original = makeDrawing();
				const ws = workspaceWithTabs([original.id]);
				await storage.writeSession(ws, [original], NOW);
				const pending = {
					documentId: original.id,
					layerId: 'blue',
					eligible: () => true,
					importId: crypto.randomUUID()
				};
				const candidate: DocumentRecord = {
					...original,
					activeLayerId: 'blue',
					layers: [
						{
							kind: 'reference',
							id: 'blue',
							name: 'blue.png',
							visible: true,
							opacity: 1,
							naturalWidth: 1,
							naturalHeight: 1,
							sourceBlob: new Blob(['blue']),
							placement: { x: 0, y: 0, scale: 1 }
						},
						...original.layers
					]
				};
				await storage.writeSession(ws, [candidate], NOW, pending);
				activeCelPixels(original, 0)[0] = 99;
				await storage.writeSession(ws, [original], NOW, pending);
				const raw = await openDB('dotorixel-studio');
				try {
					const [source] = await raw.getAllKeys('originals');
					if (damage !== 'receipt') await raw.delete('originals', source);
					if (damage !== 'source') await raw.delete('imports', source);
					await expect(storage.restore()).rejects.toThrow('required original');
					const recovered = await storage.readForRecovery(original.id);
					expect(activeCelPixels(recovered!, 0)[0]).toBe(99);
					expect(await raw.count('imports')).toBe(damage === 'source' ? 1 : 0);
				} finally {
					raw.close();
				}
			}
		);

		it.each(['missing', 'wrong frame', 'short', 'substitution'])(
			'rejects a %s Cel while preserving other recoverable drawings',
			async (damage) => {
				const x = makeDrawing({ id: 'x' }),
					y = makeDrawing({ id: 'y' });
				await storage.writeSession(workspaceWithTabs(['x', 'y']), [x, y], NOW);
				const raw = await openDB('dotorixel-studio');
				try {
					const row = (await raw.getAll('documents')).find((row) => row.id === 'x');
					const key = [row.life, row.layers[0].cels[0].key];
					const cell = await raw.get('cels', key);
					if (damage === 'missing') await raw.delete('cels', key);
					else
						await raw.put(
							'cels',
							damage === 'short'
								? { ...cell, pixels: new Uint8Array(3) }
								: damage === 'substitution'
									? { ...cell, pixels: new Uint8Array(4) }
									: { ...cell, frameId: 'other' }
						);
					await expect(storage.restore()).rejects.toThrow('Cel');
					await expect(storage.readForRecovery('x')).rejects.toThrow('Cel');
					expect((await storage.readForRecovery('y'))?.layers).toEqual(y.layers);
					expect((await storage.getWorkspace())?.tabOrder).toEqual(['x', 'y']);
				} finally {
					raw.close();
				}
			}
		);
		it('keeps the stored saved flag and creation time, and stamps the modification time', async () => {
			const createdAt = new Date('2026-06-01');
			await seedDrawing(storage, {
				...makeDrawing({ id: 'kept', saved: true, createdAt, updatedAt: createdAt }),
				untitledNumber: 1
			});

			await storage.writeSession(
				workspaceWithTabs(['kept', 'new']),
				[makeDrawing({ id: 'kept', name: 'Renamed' }), makeDrawing({ id: 'new' })],
				NOW
			);

			expect(await storage.getDocument('kept')).toMatchObject({
				name: 'Renamed',
				saved: true,
				createdAt,
				updatedAt: NOW
			});
			expect(await storage.getDocument('new')).toMatchObject({
				saved: false,
				createdAt: NOW,
				updatedAt: NOW
			});
		});

		it('hands the whole write to the browser before yielding', async () => {
			const puts = vi.spyOn(IDBObjectStore.prototype, 'put');
			const adds = vi.spyOn(IDBObjectStore.prototype, 'add');
			const commits = vi.spyOn(IDBTransaction.prototype, 'commit');
			try {
				const written = storage.writeSession(
					workspaceWithTabs(['doc-1']),
					[makeDrawing({ id: 'doc-1' })],
					NOW
				);
				expect(
					puts.mock.contexts.map((store) => store instanceof IDBObjectStore && store.name)
				).toEqual(['pins', 'workspace', 'workspace']);
				expect(puts.mock.calls[1][0]).toMatchObject({ id: 'current', tabOrder: ['doc-1'] });
				expect(
					adds.mock.contexts.map((store) => store instanceof IDBObjectStore && store.name)
				).toEqual(['cels', 'documents', 'versions', 'actions', 'actions']);
				const [cell, doc, version, opened, selected] = adds.mock.calls.map(([v]) => v);
				expect(doc.id).toBe('doc-1');
				expect(doc.layers[0].cels[0].key).toBe(cell.key);
				expect(version.token).toBe(doc.token);
				expect(opened.open.life).toBe(doc.life);
				expect(selected.select).toBe(opened.open.opening);
				expect(commits).toHaveBeenCalledTimes(1);
				await written;
			} finally {
				vi.restoreAllMocks();
			}
		});

		it.each([0, -1000])(
			'a second connection wins over a reference exit with clock delta %i',
			async (delta) => {
				const live = makeDrawing({ id: 'x', saved: true });
				await seedDrawing(storage, { ...live, untitledNumber: 1 });
				const ws = workspaceWithTabs(['x']);
				const pending = {
					documentId: 'x',
					layerId: 'blue',
					eligible: () => true,
					importId: crypto.randomUUID()
				};
				const candidate: DocumentRecord = {
					...live,
					activeLayerId: 'blue',
					layers: [
						{
							id: 'blue',
							kind: 'reference',
							name: 'blue.png',
							visible: true,
							opacity: 1,
							sourceBlob: new Blob(['blue']),
							naturalWidth: 1,
							naturalHeight: 1,
							placement: { x: 0, y: 0, scale: 1, rotation: 0 }
						},
						...live.layers
					]
				};
				const raw = await openDB('dotorixel-studio');
				try {
					const importing = storage.writeSession(ws, [candidate], NOW, pending);
					const exit = storage.writeSession(ws, [live], NOW, pending);
					await Promise.all([importing, exit]);
					expect((await storage.getDocument('x'))?.activeLayerId).toBe('blue');
					const linked = (await raw.getAll('documents')).find((row) => row.conditional);

					expect(linked.conditional.key).toBe(pending.importId);
					const abort = vi
						.spyOn(IDBTransaction.prototype, 'commit')
						.mockImplementationOnce(function (this: IDBTransaction) {
							this.abort();
						});
					try {
						await expect(
							storage.writeSession(ws, [candidate], NOW, {
								...pending,
								choice: undefined,
								importId: crypto.randomUUID()
							})
						).rejects.toThrow();
					} finally {
						abort.mockRestore();
					}
					expect((await storage.getDocument('x'))?.activeLayerId).toBe('blue');
					const absentKey = crypto.randomUUID();
					await raw.put('documents', {
						...linked,
						conditional: { ...linked.conditional, key: absentKey }
					});
					await expect(storage.getDocument('x')).rejects.toThrow('binding');
					// Model an aborted import consistently in both independent records.
					const versions = await raw.getAll('versions');
					const index = versions.findIndex((v) => v.token === linked.token);
					const keys = await raw.getAllKeys('versions');
					await raw.put('versions', { ...versions[index], conditionalKey: absentKey }, keys[index]);
					expect((await storage.getDocument('x'))?.activeLayerId).toBe(live.activeLayerId);
					const newer = { ...candidate, name: 'Newer', updatedAt: new Date(+NOW + delta) };
					activeCelPixels(newer, 1)[0] = 125;
					const peer = await SessionStorage.open();
					try {
						await peer.restore();
						await peer.writeSession(ws, [newer], newer.updatedAt, {
							documentId: 'x',
							layerId: 'blue',
							eligible: () => true,
							importId: crypto.randomUUID()
						});
					} finally {
						peer.close();
					}
					expect((await storage.getDocument('x'))?.name).toBe('Newer');
					expect((await storage.getAllSavedDocuments())[0].pixels[0]).toBe(125);
					await storage.restore();
					await storage.deleteDocument('x');
					expect(await storage.getDocument('x')).toBeUndefined();
					await seedDrawing(storage, { ...live, name: 'Recreated' });
					expect((await storage.readForRecovery('x'))?.name).toBe('Recreated');
					await storage.deleteDocument('x');
					expect(await raw.getAllKeys('keep')).toEqual([]);
					expect(await raw.count('retired')).toBe(0);
					expect(await storage.readForRecovery('x')).toBeUndefined();
					expect(await storage.review()).toEqual([]);
				} finally {
					raw.close();
				}
			}
		);

		it('reads overlapping exit edits in recovery and Saved Works until the next body replaces them', async () => {
			const original = makeDrawing({ id: 'x', saved: true, updatedAt: NOW });
			const other = makeDrawing({ id: 'y', saved: true, updatedAt: new Date('2026-06-04') });
			await seedDrawing(storage, original);
			await seedDrawing(storage, other);
			const edited = structuredClone(original);
			activeCelPixels(edited, 0)[0] = 120;
			const later = new Date('2026-06-05');
			const workspace = workspaceWithTabs(['x', 'y']);
			await storage.writeSession(workspace, [edited], later, {
				documentId: 'x',
				layerId: 'aborted',
				eligible: () => true,
				importId: crypto.randomUUID()
			});
			const reopened = await SessionStorage.open();
			try {
				const recovered = (await reopened.readForRecovery('x'))!;
				expect(activeCelPixels(recovered, 0)[0]).toBe(120);
				const saved = await reopened.getAllSavedDocuments();
				expect(saved.map((doc) => doc.id)).toEqual(['x', 'y']);
				expect(saved[0].pixels[0]).toBe(120);
				expect(saved[0].updatedAt).toEqual(later);
				await reopened.restore();
				await reopened.updateDocument('x', (doc) => ({ ...doc, name: 'Renamed' }));
				const renamed = (await storage.getDocument('x'))!;
				expect(renamed.name).toBe('Renamed');
				expect(activeCelPixels(renamed, 0)[0]).toBe(120);
			} finally {
				reopened.close();
			}
		});

		it('an aborted first import leaves a live document that can be edited or deleted', async () => {
			const live = makeDrawing({ name: 'During import' });
			const workspace = workspaceWithTabs([live.id]);
			const pending = {
				documentId: live.id,
				layerId: 'aborted',
				eligible: () => true,
				importId: crypto.randomUUID()
			};
			await storage.writeSession(workspace, [live], NOW, pending);
			expect((await storage.getDocument(live.id))?.name).toBe('During import');
			await storage.writeSession(workspace, [{ ...live, name: 'Later' }], NOW);
			expect((await storage.getDocument(live.id))?.name).toBe('Later');
			await storage.writeSession(workspace, [live], NOW, pending);
			await storage.deleteDocument(live.id);
			expect(await storage.getDocument(live.id)).toBeUndefined();
			expect(await storage.readForRecovery(live.id)).toBeUndefined();
		});

		it('keeps the saved flag and creation time set by another connection', async () => {
			const createdAt = new Date('2026-06-01');
			await storage.writeSession(
				workspaceWithTabs(['doc-1']),
				[{ ...makeDrawing({ id: 'doc-1' }), untitledNumber: 1 }],
				createdAt
			);
			const otherConnection = await SessionStorage.open();
			try {
				await otherConnection.restore();
				await otherConnection.updateDocument('doc-1', (doc) => ({
					...doc,
					createdAt,
					saved: true
				}));
			} finally {
				otherConnection.close();
			}

			const later = new Date('2026-06-04');
			await storage.writeSession(
				workspaceWithTabs(['doc-1']),
				[makeDrawing({ id: 'doc-1', name: 'Edited' })],
				later
			);

			expect(await storage.getDocument('doc-1')).toMatchObject({
				name: 'Edited',
				saved: true,
				createdAt,
				updatedAt: later
			});
		});

		it('keeps another connection’s explicit save when the writer exits immediately', async () => {
			const other = await SessionStorage.open();
			const persistence = new SessionPersistence(other);
			try {
				const ws = workspaceWithTabs(['x']);
				await other.writeSession(ws, [makeDrawing({ id: 'x' })], NOW);
				await storage.restore();
				expect((await storage.getDocument('x'))?.saved).toBe(false);
				await persistence.saveDocumentAs('x', 'Drawing');
				await expect(
					new SessionPersistence(storage).saveDocumentAs('x', 'Stale name')
				).rejects.toThrow('already saved');
				expect((await storage.getDocument('x'))?.name).toBe('Drawing');

				const edited = makeDrawing({ id: 'x', name: 'Drawing' });
				activeCelPixels(edited, 0)[0] = 255;
				const later = new Date('2026-06-04');
				const submitted = storage.writeSession(ws, [edited], later);
				storage.close();
				const result = await Promise.allSettled([submitted]);

				expect(await other.getDocument('x')).toMatchObject({
					saved: true,
					createdAt: NOW,
					updatedAt: later
				});
				expect(result[0].status).toBe('fulfilled');
				expect(await persistence.getAllSavedDocuments()).toMatchObject([
					{ id: 'x', pixels: new Uint8Array([255, 0, 0, 255]) }
				]);
				expect((await persistence.restore())?.tabs[0].layers[0]).toMatchObject({
					cels: [{ pixels: new Uint8Array([255, 0, 0, 255]) }]
				});

				await other.writeSession(workspaceWithTabs(['y']), [makeDrawing({ id: 'y' })], later);
				expect((await other.getDocument('x'))?.saved).toBe(true);
			} finally {
				other.close();
			}
		});

		it('rolls back a document update if its retention write fails', async () => {
			const original = makeDrawing({ id: 'x', saved: false, createdAt: NOW });
			await storage.writeSession(workspaceWithTabs(['x']), [original], NOW);
			const put = IDBObjectStore.prototype.put;
			const writes = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
				this: IDBObjectStore,
				...args
			) {
				if (this.name === 'keep') throw new Error('metadata write failed');
				return put.apply(this, args);
			});
			try {
				await expect(
					new SessionPersistence(storage).saveDocumentAs('x', 'New name')
				).rejects.toThrow('metadata write failed');
			} finally {
				writes.mockRestore();
			}
			expect(await storage.getDocument('x')).toMatchObject({ name: original.name, saved: false });
			expect(await storage.getAllSavedDocuments()).toEqual([]);
		});

		it('does not resurrect explicit retention after another editor deletes the work', async () => {
			const other = await SessionStorage.open();
			try {
				await seedDrawing(storage, makeDrawing({ id: 'x', saved: true, createdAt: NOW }));
				await other.restore();
				expect((await other.getDocument('x'))?.saved).toBe(true);
				await storage.deleteDocument('x');

				const edited = new Date('2026-06-04');
				await other.writeSession(workspaceWithTabs(['x']), [makeDrawing({ id: 'x' })], edited);
				expect(await storage.getDocument('x')).toBeUndefined();
				const items = await storage.review();
				expect(items).toHaveLength(1);
				expect(items[0].reason).toBe('The original was deleted');
				expect(items[0].other).toMatchObject({
					id: 'x',
					saved: false,
					createdAt: edited,
					updatedAt: edited
				});
				expect(await storage.getAllSavedDocuments()).toEqual([]);
			} finally {
				other.close();
			}
		});

		it('keeps the late edit recoverable after another writer closes the opening', async () => {
			const other = await SessionStorage.open();
			try {
				const both = workspaceWithTabs(['x', 'y']);
				const x = makeDrawing({ id: 'x' });
				const y = makeDrawing({ id: 'y' });
				await storage.writeSession(both, [x, y], NOW);
				await other.restore();

				// Queue the peer edit immediately behind the close.
				const closing = storage.writeSession(workspaceWithTabs(['y']), [], NOW);
				activeCelPixels(x, 0)[1] = 255;
				const reopening = other.writeSession(both, [x], new Date('2026-06-04'));
				await Promise.all([closing, reopening]);

				const restored = await new SessionPersistence(other).restore();
				expect(restored?.tabs.map((tab) => tab.id)).toEqual(['y']);
				const items = await other.review();
				expect(items).toHaveLength(1);
				expect(items[0]).toMatchObject({
					reason: 'Unlisted drawing',
					other: { id: 'x', saved: false }
				});
				expect(activeCelPixels(items[0].other, 0)).toEqual(new Uint8Array([0, 255, 0, 255]));
				const copy = await other.recover(items[0], 'Recovered');
				const tabs = (await new SessionPersistence(other).restore())!.tabs;
				expect(tabs.map((tab) => tab.id)).toEqual(['y', copy.id]);
				expect(tabs[1].layers[0]).toMatchObject({
					cels: [{ pixels: new Uint8Array([0, 255, 0, 255]) }]
				});
				await other.writeSession(workspaceWithTabs(['y']), [], NOW);
				expect(await other.review()).toEqual([]);
				expect((await other.getWorkspace())?.tabOrder).toEqual(['y']);
				expect((await other.getAllSavedDocuments()).map((doc) => doc.id)).toEqual([copy.id]);
			} finally {
				other.close();
			}
		});

		it.each(['timing', 'size', 'counter'])(
			'retains an empty drawing after changing only its %s',
			async (change) => {
				const side = change === 'size' ? 32 : 16;
				const initial = makeDrawing({
					id: 'changed',
					untitledNumber: 1,
					width: side,
					height: side
				});
				const doc: DocumentRecord = {
					...initial,
					automaticLayerNames: { [initial.activeLayerId]: { kind: 'pixel', number: 1 } }
				};
				expectPixelLayer(doc.layers[0]).cels[0].pixels = new Uint8Array(side * side * 4);
				if (change === 'timing') doc.frames[0].durationMs = 250;
				if (change === 'counter') doc.nextLayerNumber++;
				await storage.writeSession(workspaceWithTabs([doc.id]), [doc], NOW);
				await storage.writeSession(workspaceWithTabs([]), [], NOW);
				storage.close();
				storage = await SessionStorage.open();
				await storage.writeSession(workspaceWithTabs([]), [], NOW);
				expect((await storage.review())[0].other).toMatchObject({
					width: side,
					frames: doc.frames,
					nextLayerNumber: doc.nextLayerNumber
				});
			}
		);

		it.each(['duration', 'counter', 'width', 'duplicate', 'bytes'])(
			'rejects invalid %s before replacing a saved drawing',
			async (field) => {
				const doc = makeDrawing();
				await seedDrawing(storage, doc);
				if (field === 'duration') doc.frames[0].durationMs = 65535;
				if (field === 'counter') doc.nextLayerNumber = 0xffffffff;
				if (field === 'width') doc.width = Infinity;
				if (field === 'duplicate') doc.layers.push(doc.layers[0]);
				if (field === 'bytes') expectPixelLayer(doc.layers[0]).cels[0].pixels = new Uint8Array(3);
				await expect(
					storage.writeSession(workspaceWithTabs([doc.id]), [doc], NOW)
				).rejects.toThrow();
				expect((await storage.getDocument(doc.id))?.frames[0].durationMs).toBe(100);
			}
		);

		it('keeps the first stroke after collecting a closed blank and releasing both writers', async () => {
			const blank = makeDrawing({ id: 'blank', untitledNumber: 1, width: 16, height: 16 });
			const doc = {
				...blank,
				automaticLayerNames: { [blank.activeLayerId]: { kind: 'pixel', number: 1 } as const }
			};
			expectPixelLayer(doc.layers[0]).cels[0].pixels = new Uint8Array(16 * 16 * 4);
			const kept = makeDrawing({ id: 'kept' });
			const both = workspaceWithTabs(['blank', 'kept']);
			const one = workspaceWithTabs(['kept']);
			await storage.writeSession(both, [doc, kept], NOW);
			const peer = await SessionStorage.open();
			const disk = await openDB('dotorixel-studio');
			try {
				const live = (await peer.restore()).docs.get(doc.id)!;
				const initial = (await disk.getAll('versions')).find((v) => v.id === doc.id);
				await storage.writeSession(one, [], NOW);
				expect(await disk.getAll('actions')).toContainEqual({ closedBlank: initial.token });
				storage.close();
				expect((await disk.getAll('pins')).filter((p) => p.life === initial.life)).toHaveLength(1);
				activeCelPixels(live, 0).set([42, 0, 0, 255]);
				await peer.writeSession(both, [live], NOW);
				expect(await disk.get('documents', initial.token)).toBeUndefined();
				peer.close();
				storage = await SessionStorage.open();
				await storage.restore();
				await storage.writeSession(one, [], NOW);
				expect(await disk.count('pins')).toBe(1);
				const [item] = await storage.review();
				expect(item?.reason).toBe('Unlisted drawing');
				expect(activeCelPixels(item.other, 0)).toEqual(activeCelPixels(live, 0));
				expect((await storage.getWorkspace())!.tabOrder).toEqual(['kept']);
			} finally {
				peer.close();
				disk.close();
			}
		});

		it('collects the closed blank and its bytes only after the last reader releases it', async () => {
			const initial = makeDrawing({ id: 'blank', untitledNumber: 1, width: 16, height: 16 });
			expectPixelLayer(initial.layers[0]).cels[0].pixels = new Uint8Array(16 * 16 * 4);
			const blank: DocumentRecord = {
				...initial,
				automaticLayerNames: { [initial.activeLayerId]: { kind: 'pixel', number: 1 } }
			};
			activeCelPixels(blank, 0).fill(0);
			const kept = makeDrawing({ id: 'kept' });
			await storage.writeSession(workspaceWithTabs(['blank', 'kept']), [blank, kept], NOW);
			const peer = await SessionStorage.open();
			const disk = await openDB('dotorixel-studio');
			try {
				await peer.restore();
				const one = workspaceWithTabs(['kept']);
				await storage.writeSession(one, [], NOW);
				storage.close();
				await peer.writeSession(one, [], NOW);
				expect(await peer.review()).toEqual([]);
				expect(await disk.count('cels')).toBe(2);
				peer.close();
				storage = await SessionStorage.open();
				await storage.restore();
				await storage.writeSession(one, [], NOW);
				expect(await disk.count('documents')).toBe(1);
				expect(await disk.count('cels')).toBe(1);
				expect(await storage.getDocument('blank')).toBeUndefined();
				expect((await storage.getDocument('kept'))?.layers).toEqual(kept.layers);
			} finally {
				peer.close();
				disk.close();
			}
		});

		it('keeps only the explicitly saved drawing in Saved Works after close and discard', async () => {
			await seedDrawing(storage, makeDrawing({ id: 'open' }));
			await seedDrawing(storage, makeDrawing({ id: 'unsaved' }));
			await seedDrawing(storage, makeDrawing({ id: 'saved', saved: true }));
			await writeLayout(storage, workspaceWithTabs(['unsaved', 'saved', 'open']));

			await storage.writeSession(workspaceWithTabs(['open']), [], NOW);

			expect((await storage.getWorkspace())?.tabOrder).toEqual(['open']);
			expect((await storage.getAllSavedDocuments()).map((doc) => doc.id)).toEqual(['saved']);
			expect((await storage.review()).map((item) => item.other.id)).toEqual(['unsaved']);
			await storage.deleteDocument('unsaved');
			expect(await storage.review()).toEqual([]);
			expect(await storage.getDocument('unsaved')).toBeUndefined();
			expect(await storage.getDocument('saved')).toBeDefined();
		});

		it.each(['first', 'kept'])(
			'retries the entire %s batch after repeated append failures',
			async (mode) => {
				const a = makeDrawing({ id: 'a' });
				const b = makeDrawing({ id: 'b' });
				const ws = workspaceWithTabs(['a', 'b']);
				if (mode === 'kept') {
					await storage.writeSession(ws, [a, b], NOW);
					await storage.updateDocument('b', (doc) => ({ ...doc, saved: true }));
				}
				activeCelPixels(b, 0)[0] = 77;
				activeCelPixels(a, 0)[0] = 22;
				const append = IDBObjectStore.prototype.add;
				const spy = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
					this: IDBObjectStore,
					...args
				) {
					if (this.name === 'documents' && args[0].id === 'b')
						throw new DOMException('append', 'UnknownError');
					return append.apply(this, args);
				});
				try {
					for (let attempt = 0; attempt < 2; attempt++) {
						await expect(storage.writeSession(ws, [a, b], NOW)).rejects.toMatchObject({
							name: 'UnknownError'
						});
						expect((await storage.getDocument('a'))?.layers).not.toEqual(a.layers);
					}
				} finally {
					spy.mockRestore();
				}
				await storage.writeSession(ws, [a, b], NOW);
				const restored = await storage.restore();
				expect(restored.docs.get('a')?.layers).toEqual(a.layers);
				expect(restored.docs.get('b')).toMatchObject({ layers: b.layers, saved: mode === 'kept' });
				expect(await storage.review()).toEqual([]);
			}
		);

		it.each([false, true])(
			'stores an identical concurrent exit when its predecessor aborts (existing %s)',
			async (existing) => {
				const doc = makeDrawing();
				const ws = workspaceWithTabs([doc.id]);
				if (existing) await storage.writeSession(ws, [doc], NOW);
				activeCelPixels(doc, 0)[0] = 89;
				const spy = vi.spyOn(IDBTransaction.prototype, 'commit').mockImplementationOnce(function (
					this: IDBTransaction
				) {
					this.abort();
				});
				try {
					const first = storage.writeSession(ws, [doc], NOW);
					const exit = storage.writeSession(ws, [doc], NOW);
					const immediately = storage.restore();
					await expect(first).rejects.toThrow();
					await exit;
					expect((await immediately).docs.get(doc.id)?.layers).toEqual(doc.layers);
					expect(await storage.review()).toEqual([]);
				} finally {
					spy.mockRestore();
				}
			}
		);

		it('does not discard a first write with an unresolved outcome', async () => {
			const doc = makeDrawing();
			const ws = workspaceWithTabs([doc.id]);
			const first = storage.writeSession(ws, [doc], NOW);
			const removal = storage.deleteDocument(doc.id, workspaceWithTabs([]));
			await Promise.all([first, expect(removal).rejects.toThrow()]);
			expect((await storage.restore()).docs.get(doc.id)?.layers).toEqual(doc.layers);
		});

		it('rejects deletion after another window advances or reuses the public ID', async () => {
			const doc = makeDrawing({ id: 'same', saved: true });
			await seedDrawing(storage, doc);
			const peer = await SessionStorage.open();
			try {
				await peer.restore();
				const ws = workspaceWithTabs([doc.id]);
				await peer.writeSession(ws, [{ ...doc, name: 'Changed' }], NOW);
				await peer.updateDocument(doc.id, (old) => ({ ...old, name: 'Changed' }));
				await expect(storage.deleteDocument(doc.id)).rejects.toThrow();
				expect((await peer.getDocument(doc.id))?.name).toBe('Changed');
				await peer.deleteDocument(doc.id);
				await seedDrawing(peer, { ...doc, name: 'Replacement' });
				await expect(storage.deleteDocument(doc.id)).rejects.toThrow();
				expect((await peer.getDocument(doc.id))?.name).toBe('Replacement');
			} finally {
				peer.close();
			}
		});

		it('a repeated delete cannot bind to a new owner in another window', async () => {
			const doc = makeDrawing({ id: 'reused', saved: true });
			await seedDrawing(storage, doc);
			await storage.deleteDocument(doc.id);
			const peer = await SessionStorage.open();
			try {
				await seedDrawing(peer, { ...doc, name: 'Replacement' });
				await expect(storage.deleteDocument(doc.id)).rejects.toThrow();
				expect(await peer.getAllSavedDocuments()).toMatchObject([{ name: 'Replacement' }]);
			} finally {
				peer.close();
			}
		});

		it('a stale Saved Works selection cannot delete a replacement', async () => {
			const doc = makeDrawing({ id: 'selected', saved: true });
			await seedDrawing(storage, doc);
			const reader = await SessionStorage.open();
			try {
				expect(await reader.getAllSavedDocuments()).toMatchObject([{ id: doc.id }]);
				await storage.deleteDocument(doc.id);
				await seedDrawing(storage, { ...doc, name: 'New saved work' });
				await expect(reader.deleteDocument(doc.id)).rejects.toThrow();
				expect(await storage.getAllSavedDocuments()).toMatchObject([{ name: 'New saved work' }]);
			} finally {
				reader.close();
			}
		});

		it('does not use a bare public ID to discard a peer through a missing tab', async () => {
			const doc = makeDrawing({ id: 'foreign', saved: true });
			await seedDrawing(storage, doc);
			const reader = await SessionStorage.open();
			try {
				await expect(reader.deleteDocument(doc.id, workspaceWithTabs([]))).rejects.toThrow();
				await expect(reader.deleteDocument(doc.id)).rejects.toThrow('Absent drawing');
				expect(await storage.getAllSavedDocuments()).toMatchObject([{ id: 'foreign' }]);
			} finally {
				reader.close();
			}
		});

		it('a failed first save cannot inherit the saved status of a reused ID or retire its owner', async () => {
			const doc = makeDrawing({ id: 'same' });
			const ws = workspaceWithTabs([doc.id]);
			const spy = vi.spyOn(IDBTransaction.prototype, 'commit').mockImplementationOnce(function (
				this: IDBTransaction
			) {
				this.abort();
			});
			try {
				await expect(storage.writeSession(ws, [doc], NOW)).rejects.toThrow();
			} finally {
				spy.mockRestore();
			}
			const peer = await SessionStorage.open();
			try {
				await seedDrawing(peer, { ...doc, name: 'Peer', saved: true });
				expect(await new SessionPersistence(storage).isDocumentSaved(doc.id)).toBe(false);
				await storage.deleteDocument(doc.id, workspaceWithTabs([]));
				expect((await peer.restore()).docs.get(doc.id)).toMatchObject({
					name: 'Peer',
					saved: true
				});
				expect(await peer.review()).toEqual([]);
			} finally {
				peer.close();
			}
		});

		it('a peer keep made while the unsaved dialog is open vetoes discard', async () => {
			const doc = makeDrawing();
			await seedDrawing(storage, doc);
			const peer = await SessionStorage.open();
			try {
				await peer.restore();
				await peer.updateDocument(doc.id, (old) => ({ ...old, name: 'Kept by peer' }));
				await expect(storage.deleteDocument(doc.id, workspaceWithTabs([]))).rejects.toThrow();
				expect(await peer.getAllSavedDocuments()).toMatchObject([{ name: 'Kept by peer' }]);
			} finally {
				peer.close();
			}
		});

		it.each([false, true])(
			'shares the actual result of a repeated reference exit (abort %s)',
			async (fail) => {
				const doc = makeDrawing();
				await seedDrawing(storage, doc);
				const ws = workspaceWithTabs([doc.id]);
				const pending = {
					documentId: doc.id,
					layerId: 'blue',
					eligible: () => true,
					importId: crypto.randomUUID()
				};
				const candidate: DocumentRecord = {
					...doc,
					activeLayerId: 'blue',
					layers: [
						{
							id: 'blue',
							kind: 'reference',
							name: 'blue.png',
							visible: true,
							opacity: 1,
							sourceBlob: new Blob(['blue']),
							naturalWidth: 1,
							naturalHeight: 1,
							placement: { x: 0, y: 0, scale: 1, rotation: 0 }
						},
						...doc.layers
					]
				};
				const importing = storage.writeSession(ws, [candidate], NOW, pending);
				activeCelPixels(doc, 0)[0] = 123;
				const spy = vi.spyOn(IDBTransaction.prototype, 'commit');
				if (fail)
					spy.mockImplementationOnce(function (this: IDBTransaction) {
						this.abort();
					});
				const raw = openDB('dotorixel-studio');
				try {
					const exit = () => storage.writeSession(ws, [doc], NOW, pending);
					const results = await Promise.allSettled([importing, exit(), exit()]);
					expect(results.map((r) => r.status)).toEqual(
						fail ? ['fulfilled', 'rejected', 'rejected'] : ['fulfilled', 'fulfilled', 'fulfilled']
					);
					if (fail) await exit();
					const rows = await (await raw).getAll('versions');
					expect(rows.filter((row) => row.role === 'head')).toHaveLength(1);
					const head = rows.find((row) => row.role === 'head');
					const conditional = await (await raw).get('documents', head.token);
					expect(conditional.conditional.key).toBe(pending.importId);
					expect(rows.filter((row) => row.base === head.base)).toHaveLength(1);
					expect(activeCelPixels((await storage.getDocument(doc.id))!, 1)[0]).toBe(123);
					// Another exit can follow a live stroke cancellation before publication.
					for (const value of [124, 125, 0]) {
						activeCelPixels(doc, 0)[0] = value;
						await exit();
						const saved = (await storage.getDocument(doc.id))!;
						expect(saved.layers[0].name).toBe('blue.png');
						expect(activeCelPixels(saved, 1)[0]).toBe(value);
					}
					// Undoing the import can reproduce the exact pre-publication snapshot.
					await storage.writeSession(ws, [doc], NOW);
					expect((await storage.getDocument(doc.id))!.layers).toEqual(doc.layers);
					expect(await storage.review()).toEqual([]);
				} finally {
					spy.mockRestore();
					(await raw).close();
				}
			}
		);

		it('retries identical pixels after a synchronous document append failure', async () => {
			const ws = workspaceWithTabs(['doc-1']);
			const doc = makeDrawing();
			const append = IDBObjectStore.prototype.add;
			const spy = vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
				this: IDBObjectStore,
				...args
			) {
				if (this.name === 'documents') throw new DOMException('write failed', 'UnknownError');
				return append.apply(this, args);
			});
			try {
				await expect(storage.writeSession(ws, [doc], NOW)).rejects.toMatchObject({
					name: 'UnknownError'
				});
			} finally {
				spy.mockRestore();
			}
			expect(await storage.getDocument(doc.id)).toBeUndefined();
			await storage.writeSession(ws, [doc], NOW);
			const disk = await openDB('dotorixel-studio');
			try {
				expect(await disk.count('documents')).toBe(1);
				expect(await disk.count('workspace')).toBe(2);
			} finally {
				disk.close();
			}
			expect((await storage.getDocument(doc.id))?.layers).toEqual(doc.layers);
			expect((await storage.restore()).workspace?.tabOrder).toEqual(ws.tabOrder);
		});

		it('leaves storage as it was when any part of the write fails', async () => {
			await storage.writeSession(
				workspaceWithTabs(['doc-1']),
				[makeDrawing({ id: 'doc-1', name: 'Before' })],
				NOW
			);
			const uncloneable = workspaceWithTabs(['doc-1', 'doc-2']);
			Object.defineProperty(uncloneable.viewports, 'doc-2', { enumerable: true, value: () => {} });

			await expect(
				storage.writeSession(
					uncloneable,
					[makeDrawing({ id: 'doc-1', name: 'After' }), makeDrawing({ id: 'doc-2' })],
					NOW
				)
			).rejects.toThrow();

			expect((await storage.getDocument('doc-1'))!.name).toBe('Before');
			expect(await storage.getDocument('doc-2')).toBeUndefined();
			expect((await storage.getWorkspace())!.tabOrder).toEqual(['doc-1']);
		});

		it('keeps an unreadable closed document without blocking the save', async () => {
			await seedDrawing(storage, makeDrawing({ id: 'unreadable' }));
			await corruptHead('unreadable', { schemaVersion: 99 });
			await writeLayout(storage, workspaceWithTabs(['unreadable']));

			await storage.writeSession(workspaceWithTabs(['new']), [makeDrawing({ id: 'new' })], NOW);

			expect(await storage.getDocument('new')).toBeDefined();
			await expect(storage.getDocument('unreadable')).rejects.toThrow('schemaVersion');
		});
	});

	describe('workspace CRUD', () => {
		it('returns undefined for a non-existent workspace', async () => {
			const result = await storage.getWorkspace();

			expect(result).toBeUndefined();
		});

		it('stores and retrieves workspace metadata', async () => {
			const ws: WorkspaceRecord = {
				id: 'current',
				tabOrder: ['doc-1'],
				activeTabIndex: 0,
				sharedState: {
					activeTool: 'line',
					foregroundColor: { r: 255, g: 0, b: 0, a: 255 },
					backgroundColor: { r: 255, g: 255, b: 255, a: 255 },
					recentColors: ['#ff0000', '#00ff00']
				},
				viewports: {
					'doc-1': {
						pixelSize: 32,
						zoom: 2.5,
						panX: 100,
						panY: -50,
						showGrid: false,
						gridColor: '#ECE5D9'
					}
				}
			};

			await seedDrawing(storage, makeDrawing());
			await writeLayout(storage, ws);
			const retrieved = await storage.getWorkspace();

			expect(retrieved).toBeDefined();
			expect(retrieved!.tabOrder).toEqual(['doc-1']);
			expect(retrieved!.activeTabIndex).toBe(0);
			expect(retrieved!.sharedState.activeTool).toBe('line');
			expect(retrieved!.sharedState.foregroundColor).toEqual({ r: 255, g: 0, b: 0, a: 255 });
			expect(retrieved!.sharedState.recentColors).toEqual(['#ff0000', '#00ff00']);
			expect(retrieved!.viewports['doc-1'].zoom).toBe(2.5);
			expect(retrieved!.viewports['doc-1'].panX).toBe(100);
			expect(retrieved!.viewports['doc-1'].showGrid).toBe(false);
		});
	});
});
