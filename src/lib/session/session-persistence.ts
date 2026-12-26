import { documentName } from '$lib/canvas/automatic-names';
import type {
	WorkspaceSaveSource,
	WorkspaceSnapshot,
	TabSnapshot,
	LayerSnapshot,
	ReferenceLayerSnapshot,
	SharedStateSnapshot
} from '$lib/canvas/workspace-snapshot';
import {
	DEFAULT_CENTER_GUIDE_AXES,
	centerGuideAppearanceFromStored,
	centerGuideAxesFromStored
} from '$lib/canvas/center-guides';
import type { ViewportData } from '$lib/canvas/viewport';
import type { ReferenceImage } from '$lib/reference-images/reference-image-types';
import type { ReferenceWindowState } from '$lib/reference-images/reference-window-state-types';
import { decodeReferenceBlob } from '$lib/reference-images/decode-reference-blob';
import type { SessionStorage } from './session-storage';
import type {
	DisplayStateRecord,
	DocumentContentRecord,
	DocumentRecord,
	LayerRecordV6,
	MarqueeRecord,
	ReferenceImageRecord,
	SavedDocumentSummary,
	SelectionClipboardRecord,
	SharedStateRecord,
	ViewportRecord,
	WorkspaceRecord
} from './session-storage-types';

const DEFAULT_VIEWPORT: ViewportData = {
	pixelSize: 32,
	zoom: 1.0,
	panX: 0,
	panY: 0,
	showGrid: true,
	gridColor: '#cccccc',
	showOnionSkin: false,
	showCenterGuides: false,
	centerGuideAxes: DEFAULT_CENTER_GUIDE_AXES
};

/** Hydrates a viewport record, defaulting the fields that older records lack. */
function hydrateViewport(record: ViewportRecord): ViewportData {
	return {
		...record,
		showOnionSkin: record.showOnionSkin ?? DEFAULT_VIEWPORT.showOnionSkin,
		showCenterGuides: record.showCenterGuides ?? DEFAULT_VIEWPORT.showCenterGuides,
		centerGuideAxes: centerGuideAxesFromStored(record.centerGuideAxes)
	};
}

function isReferenceLayer(layer: LayerSnapshot): layer is ReferenceLayerSnapshot {
	return 'kind' in layer && layer.kind === 'reference';
}

/**
 * Serializes a snapshot layer into a V6 record. A Pixel Layer carries one Cel per
 * frame, copied through as-is; the Reference Layer is frame-independent.
 */
function serializeLayer(layer: LayerSnapshot): LayerRecordV6 {
	if (isReferenceLayer(layer)) {
		return {
			kind: 'reference',
			id: layer.id,
			name: layer.name,
			visible: layer.visible,
			opacity: layer.opacity,
			sourceBlob: layer.sourceBlob,
			naturalWidth: layer.naturalWidth,
			naturalHeight: layer.naturalHeight,
			placement: { ...layer.placement }
		};
	}
	return {
		kind: 'pixel',
		id: layer.id,
		name: layer.name,
		cels: layer.cels.map((cel) => ({ frameId: cel.frameId, pixels: cel.pixels.slice() })),
		visible: layer.visible,
		opacity: layer.opacity
	};
}

function copyMarquee(marquee: MarqueeRecord | null | undefined): MarqueeRecord | null {
	return marquee ? { ...marquee } : null;
}

function copySelectionClipboard(
	clipboard: SelectionClipboardRecord | null | undefined
): SelectionClipboardRecord | null {
	return clipboard
		? {
				pixels: clipboard.pixels.slice(),
				width: clipboard.width,
				height: clipboard.height
			}
		: null;
}

function hydrateSharedState(sharedState: SharedStateRecord): SharedStateSnapshot {
	return {
		activeTool: sharedState.activeTool,
		foregroundColor: { ...sharedState.foregroundColor },
		backgroundColor: { ...sharedState.backgroundColor },
		recentColors: [...sharedState.recentColors],
		pixelPerfect: sharedState.pixelPerfect,
		selectionClipboard: copySelectionClipboard(sharedState.selectionClipboard),
		centerGuideAppearance: centerGuideAppearanceFromStored(sharedState.centerGuideAppearance)
	};
}

/**
 * Hydrates a V6 record layer into a snapshot layer. A Pixel Layer carries every
 * Cel through unchanged; the Reference Layer is frame-independent and decodes its
 * source blob into RGBA as before.
 */
async function hydrateLayer(layer: LayerRecordV6): Promise<LayerSnapshot> {
	if (layer.kind === 'pixel') {
		return {
			kind: 'pixel',
			id: layer.id,
			name: layer.name,
			cels: layer.cels.map((cel) => ({ frameId: cel.frameId, pixels: cel.pixels.slice() })),
			visible: layer.visible,
			opacity: layer.opacity
		};
	}
	const decoded = await decodeReferenceBlob(layer.sourceBlob);
	return {
		...layer,
		placement: { ...layer.placement },
		sourceRgba: new Uint8Array(decoded.data)
	};
}

/**
 * Maps a persisted document record to a Tab snapshot, hydrating every layer. The
 * viewport is resolved by the caller: reopening a saved document resets it to
 * DEFAULT_VIEWPORT, while restoring a workspace tab carries its per-tab viewport.
 */
async function recordToTabSnapshot(
	doc: DocumentRecord,
	viewport: TabSnapshot['viewport']
): Promise<TabSnapshot> {
	return {
		id: doc.id,
		name: doc.name,
		untitledNumber: doc.untitledNumber,
		automaticLayerNames: doc.automaticLayerNames,
		width: doc.width,
		height: doc.height,
		marquee: copyMarquee(doc.marquee),
		layers: await Promise.all(doc.layers.map((layer) => hydrateLayer(layer))),
		frames: doc.frames.map((frame) => ({ id: frame.id, durationMs: frame.durationMs })),
		activeFrameId: doc.activeFrameId,
		activeLayerId: doc.activeLayerId,
		nextLayerNumber: doc.nextLayerNumber,
		timelinePanelCollapsed: doc.timelinePanelCollapsed,
		viewport
	};
}

export class SessionPersistence {
	#storage: SessionStorage;
	#lastKnownOpenTabIds = new Set<string>();

	constructor(storage: SessionStorage) {
		this.#storage = storage;
	}

	/**
	 * Writes the workspace record and only the open documents named in
	 * `dirtyDocIds`; an empty set writes the workspace record alone. Each
	 * rewritten document gets a fresh `updatedAt`, so name only documents whose
	 * content changed. Live tabs are read and the workspace and selected
	 * documents submitted in one transaction before yielding. Cleanup of
	 * closed, unsaved documents runs separately after that commit.
	 */
	async save(source: WorkspaceSaveSource, dirtyDocIds: ReadonlySet<string>): Promise<void> {
		await this.#write(source, (documentId) => dirtyDocIds.has(documentId));
	}

	/**
	 * Writes the workspace record and every open document, refreshing each
	 * document's `updatedAt`. Otherwise behaves like `save`.
	 */
	async saveAll(snapshot: WorkspaceSnapshot): Promise<void> {
		await this.#write(snapshot, () => true);
	}

	async #write(
		source: WorkspaceSaveSource,
		shouldWriteDocument: (documentId: string) => boolean,
		discardId?: string
	): Promise<void> {
		const tabOrder: string[] = [];
		const documents: DocumentContentRecord[] = [];
		const viewports: Record<string, TabSnapshot['viewport']> = {};
		const references: Record<string, ReferenceImageRecord[]> = {};
		const displayStates: Record<string, DisplayStateRecord[]> = {};

		let activeTabIndex = source.activeTabIndex;
		for (const entry of source.tabs) {
			const { id, viewport } = entry;
			if (id === discardId) {
				if (tabOrder.length < activeTabIndex) activeTabIndex--;
				continue;
			}
			tabOrder.push(id);

			if (shouldWriteDocument(id)) {
				const tab = 'toSnapshot' in entry ? entry.toSnapshot() : entry;
				documents.push({
					schemaVersion: 7,
					id: tab.id,
					name: tab.name,
					untitledNumber: tab.untitledNumber,
					automaticLayerNames: tab.automaticLayerNames,
					width: tab.width,
					height: tab.height,
					marquee: copyMarquee(tab.marquee),
					frames: tab.frames.map((frame) => ({ id: frame.id, durationMs: frame.durationMs })),
					activeFrameId: tab.activeFrameId,
					layers: tab.layers.map((layer) => serializeLayer(layer)),
					activeLayerId: tab.activeLayerId,
					nextLayerNumber: tab.nextLayerNumber,
					timelinePanelCollapsed: tab.timelinePanelCollapsed
				});
			}

			viewports[id] = { ...viewport };

			const refs = source.references?.[id];
			if (refs && refs.length > 0) {
				references[id] = refs.map((r) => ({ ...r }));
			}

			const states = source.displayStates?.[id];
			if (states && states.length > 0) {
				displayStates[id] = states.map((s) => ({ ...s }));
			}
		}

		const workspace: WorkspaceRecord = {
			id: 'current',
			tabOrder,
			activeTabIndex: Math.min(activeTabIndex, tabOrder.length - 1),
			sharedState: {
				activeTool: source.sharedState.activeTool,
				foregroundColor: { ...source.sharedState.foregroundColor },
				backgroundColor: { ...source.sharedState.backgroundColor },
				recentColors: [...source.sharedState.recentColors],
				pixelPerfect: source.sharedState.pixelPerfect,
				selectionClipboard: copySelectionClipboard(source.sharedState.selectionClipboard),
				centerGuideAppearance: source.sharedState.centerGuideAppearance && {
					...source.sharedState.centerGuideAppearance
				}
			},
			viewports,
			references,
			displayStates
		};

		if (discardId !== undefined) return this.#storage.deleteDocument(discardId, workspace);
		const cleanupCandidates = this.#lastKnownOpenTabIds;
		const pendingTabIds = new Set([...cleanupCandidates, ...tabOrder]);
		this.#lastKnownOpenTabIds = pendingTabIds;
		await this.#storage.writeSession(workspace, documents, new Date(), cleanupCandidates);
		if (this.#lastKnownOpenTabIds === pendingTabIds) {
			this.#lastKnownOpenTabIds = new Set(tabOrder);
		}
	}

	async isDocumentSaved(id: string): Promise<boolean> {
		const doc = await this.#storage.getDocument(id);
		return doc?.saved ?? false;
	}

	async saveDocumentAs(id: string, name?: string): Promise<void> {
		await this.#storage.updateDocument(id, (doc) =>
			name === undefined
				? { ...doc, saved: true }
				: { ...doc, saved: true, name, untitledNumber: undefined }
		);
	}

	async getAllSavedDocuments(): Promise<SavedDocumentSummary[]> {
		const documents = await this.#storage.getAllSavedDocuments();
		return documents.map((doc) => ({ ...doc, name: documentName(doc) }));
	}

	async getSavedDocumentSnapshot(id: string): Promise<TabSnapshot | null> {
		const doc = await this.#storage.getDocument(id);
		if (!doc || !doc.saved) return null;
		// Reopening a saved document resets the viewport.
		return recordToTabSnapshot(doc, DEFAULT_VIEWPORT);
	}

	async discardTab(source: WorkspaceSaveSource, id: string): Promise<void> {
		await this.#write(source, () => false, id);
	}

	async deleteDocument(id: string): Promise<void> {
		await this.#storage.deleteDocument(id);
	}

	async restore(): Promise<WorkspaceSnapshot | null> {
		this.#lastKnownOpenTabIds.clear();
		const ws = await this.#storage.getWorkspace();
		if (!ws) return null;

		const snapshot = await this.#restoreTabsSkippingOnlyMissingRecords(ws);
		if (snapshot) this.#lastKnownOpenTabIds = new Set(snapshot.tabs.map(tab => tab.id));
		return snapshot;
	}

	async #restoreTabsSkippingOnlyMissingRecords(ws: WorkspaceRecord): Promise<WorkspaceSnapshot | null> {
		const tabs: TabSnapshot[] = [];
		const references: Record<string, ReferenceImage[]> = {};
		const displayStates: Record<string, ReferenceWindowState[]> = {};
		let activeTabIndex = 0;
		for (const [index, docId] of ws.tabOrder.entries()) {
			const doc = await this.#storage.getDocument(docId);
			if (!doc) continue;
			const viewport = hydrateViewport(ws.viewports[docId] ?? DEFAULT_VIEWPORT);
			const tab = await recordToTabSnapshot(doc, viewport);
			const refs = ws.references?.[docId]?.map((r) => ({ ...r }));
			const states = ws.displayStates?.[docId]?.map((s) => ({ ...s }));
			if (refs) references[docId] = refs;
			if (states) displayStates[docId] = states;
			if (index < ws.activeTabIndex) activeTabIndex++;
			tabs.push(tab);
		}

		if (tabs.length === 0) return null;
		const sharedState = hydrateSharedState(ws.sharedState);
		return {
			tabs,
			activeTabIndex: Math.min(activeTabIndex, tabs.length - 1),
			sharedState,
			references,
			displayStates
		};
	}
}
