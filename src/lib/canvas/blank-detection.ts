import type { TabSnapshot } from './workspace-snapshot';
import { DEFAULT_FRAME_DURATION_MS } from '$lib/session/session-storage-types';
import type { DocumentContentRecord } from '$lib/session/session-storage-types';

/** Returns true when every pixel is fully transparent (all bytes zero). */
export function isBlankCanvas(pixels: Uint8Array): boolean {
	return pixels.every((byte) => byte === 0);
}

export const DEFAULT_CANVAS_DIMENSION = 16;

/** Only an untouched automatic opening is eligible for silent close and reclamation. */
export function isInitialDrawing(d: TabSnapshot | DocumentContentRecord) {
	const layer = d.layers[0];
	const automatic = layer && d.automaticLayerNames?.[layer.id];
	return (
		d.untitledNumber !== undefined &&
		d.width === DEFAULT_CANVAS_DIMENSION &&
		d.height === DEFAULT_CANVAS_DIMENSION &&
		!d.marquee &&
		d.nextLayerNumber === 2 &&
		d.frames.length === 1 &&
		d.frames[0].durationMs === DEFAULT_FRAME_DURATION_MS &&
		d.layers.length === 1 &&
		layer.kind === 'pixel' &&
		layer.cels.length === 1 &&
		layer.visible &&
		layer.opacity === 1 &&
		automatic?.kind === 'pixel' &&
		automatic.number === 1 &&
		isBlankCanvas(layer.cels[0].pixels)
	);
}
