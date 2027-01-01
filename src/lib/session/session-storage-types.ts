import type { AutomaticNames } from '$lib/canvas/automatic-names';

/** One hydrated drawing, independent of the IndexedDB representation. */
export interface DocumentRecord extends AutomaticNames {
	schemaVersion: 1;
	id: string;
	name: string;
	width: number;
	height: number;
	saved: boolean;
	createdAt: Date;
	updatedAt: Date;
	frames: FrameRecord[];
	activeFrameId: string;
	layers: LayerRecord[];
	activeLayerId: string;
	nextLayerNumber: number;
	timelinePanelCollapsed: boolean;
	marquee: MarqueeRecord | null;
}

/** What a save supplies for a document; storage owns the fields left out. */
export type DocumentContentRecord = Omit<DocumentRecord, 'saved' | 'createdAt' | 'updatedAt'>;

/** Lightweight summary for browsing saved documents (excludes schemaVersion, saved, createdAt) */
export interface SavedDocumentSummary {
	untitledNumber?: number;
	id: string;
	name: string;
	width: number;
	height: number;
	pixels: Uint8Array;
	updatedAt: Date;
}

export interface FlatLayer {
	id: string;
	name: string;
	pixels: Uint8Array;
	visible: boolean;
	opacity: number;
}

export interface ReferencePlacementRecord {
	x: number;
	y: number;
	scale: number;
	/**
	 * Number of 90° clockwise turns applied to the source image, in `0..=3`.
	 * Defaults to 0 (no rotation).
	 */
	rotation?: number;
}

export interface PixelLayerRecord extends FlatLayer {
	kind: 'pixel';
}

export interface ReferenceLayerRecord {
	kind: 'reference';
	id: string;
	name: string;
	visible: boolean;
	opacity: number;
	sourceBlob: Blob;
	sourceChecksum?: number;
	naturalWidth: number;
	naturalHeight: number;
	placement: ReferencePlacementRecord;
}

export interface MarqueeRecord {
	x: number;
	y: number;
	width: number;
	height: number;
}

export const DEFAULT_FRAME_DURATION_MS = 100;

/** Stored durations must round-trip through the web binding without clamping. */
export function isFrameDuration(ms: number) {
	return Number.isInteger(ms) && ms >= 1 && ms <= 60_000;
}

export interface FrameRecord {
	id: string;
	/** How long the frame is held during playback, in milliseconds. */
	durationMs: number;
}

/** One Pixel Layer's pixel buffer for one Frame — the (layer × frame) grid cell. */
export interface CelRecord {
	frameId: string;
	pixels: Uint8Array;
}

export interface CelLayer {
	kind: 'pixel';
	id: string;
	name: string;
	cels: CelRecord[];
	visible: boolean;
	opacity: number;
}

export type LayerRecord = CelLayer | ReferenceLayerRecord;

/**
 * Source-over composite of every visible layer at its declared opacity.
 * Used to build a single thumbnail buffer for the saved-work browser. A
 * deliberate WASM-free parallel to the Rust core composite so the landing route
 * ships no wasm bundle; the two share one source-over formula and are pinned
 * together by `composite-parity.test.ts` — they agree to within 1 per channel,
 * the only gap being Rust `f32` vs JS `f64` rounding.
 */
export function compositeLayers(doc: {
	width: number;
	height: number;
	layers: FlatLayer[];
}): Uint8Array {
	const out = new Uint8Array(doc.width * doc.height * 4);
	for (const layer of doc.layers) {
		if (!layer.visible || layer.opacity <= 0) continue;
		const src = layer.pixels;
		for (let i = 0; i < out.length; i += 4) {
			const srcAlpha = (src[i + 3] / 255) * layer.opacity;
			if (srcAlpha <= 0) continue;
			const dstAlpha = out[i + 3] / 255;
			const outAlpha = srcAlpha + dstAlpha * (1 - srcAlpha);
			if (outAlpha <= 0) continue;
			const dstWeight = dstAlpha * (1 - srcAlpha);
			out[i] = Math.round((src[i] * srcAlpha + out[i] * dstWeight) / outAlpha);
			out[i + 1] = Math.round((src[i + 1] * srcAlpha + out[i + 1] * dstWeight) / outAlpha);
			out[i + 2] = Math.round((src[i + 2] * srcAlpha + out[i + 2] * dstWeight) / outAlpha);
			out[i + 3] = Math.round(outAlpha * 255);
		}
	}
	return out;
}

/**
 * The pixels of a Pixel Layer's Cel at a given Frame. The grid invariant
 * guarantees exactly one Cel per frame, so an absent Cel signals a corrupt
 * record rather than an expected state.
 */
export function celPixelsForFrame(layer: CelLayer, frameId: string): Uint8Array {
	const cel = layer.cels.find((entry) => entry.frameId === frameId);
	if (!cel) {
		throw new Error(`Pixel Layer ${layer.id} is missing a cel for frame ${frameId}`);
	}
	return cel.pixels;
}

export function compositeForExportSummary(
	doc: Pick<DocumentRecord, 'layers' | 'width' | 'height' | 'activeFrameId'>
): Uint8Array {
	const layers = doc.layers
		.filter((l) => l.kind === 'pixel')
		.map((layer) => ({
			...layer,
			pixels: celPixelsForFrame(layer, doc.activeFrameId)
		}));
	return compositeLayers({ width: doc.width, height: doc.height, layers });
}

export interface SharedStateRecord {
	activeTool: string;
	foregroundColor: { r: number; g: number; b: number; a: number };
	backgroundColor: { r: number; g: number; b: number; a: number };
	recentColors: string[];
	pixelPerfect?: boolean;
	selectionClipboard?: SelectionClipboardRecord | null;
	centerGuideAppearance?: { lineStyle: string; color: string };
}

export interface SelectionClipboardRecord {
	pixels: Uint8Array;
	width: number;
	height: number;
}

export interface ViewportRecord {
	pixelSize: number;
	zoom: number;
	panX: number;
	panY: number;
	showGrid: boolean;
	gridColor: string;
	showOnionSkin?: boolean;
	showCenterGuides?: boolean;
	centerGuideAxes?: string;
}

export interface ReferenceImageRecord {
	id: string;
	filename: string;
	blob: Blob;
	thumbnail: Blob;
	mimeType: string;
	naturalWidth: number;
	naturalHeight: number;
	byteSize: number;
	addedAt: Date;
}

export interface DisplayStateRecord {
	refId: string;
	visible: boolean;
	x: number;
	y: number;
	width: number;
	height: number;
	minimized: boolean;
	zOrder: number;
}

export interface WorkspaceRecord {
	id: string;
	tabOrder: string[];
	activeTabIndex: number;
	sharedState: SharedStateRecord;
	viewports: Record<string, ViewportRecord>;
	references?: Record<string, ReferenceImageRecord[]>;
	displayStates?: Record<string, DisplayStateRecord[]>;
}
