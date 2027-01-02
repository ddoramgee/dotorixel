import { checksum } from '$lib/checksum';
import { enqueue, uuid, type Read, type Tx } from './version-store';

const VALUE_BUDGET_BYTES = 64 * 1024;
const STRUCTURED_CLONE_RESERVE_BYTES = 16 * 1024;
const PART_BYTES = VALUE_BUDGET_BYTES - STRUCTURED_CLONE_RESERVE_BYTES;
export interface CelLink {
	frameId: string;
	key: string;
	parts?: string[];
	checksum?: number;
}

export function writeCel(
	tx: Tx,
	life: string,
	layerId: string,
	frameId: string,
	pixels: Uint8Array
): CelLink {
	const keys = [];
	for (let start = 0; start < pixels.length; start += PART_BYTES) {
		const key = uuid();
		keys.push(key);
		// subarray would clone the entire backing buffer.
		const part = pixels.length > PART_BYTES ? pixels.slice(start, start + PART_BYTES) : pixels;
		enqueue(tx.objectStore('cels').add({ life, key, layerId, frameId, pixels: part }));
	}
	return {
		frameId,
		key: keys[0],
		parts: keys.length > 1 ? keys.slice(1) : undefined,
		checksum: checksum(pixels)
	};
}

export async function readCel(
	tx: Read,
	life: string,
	layerId: string,
	link: CelLink,
	size: number
) {
	const { frameId, key, parts = [] } = link;
	if (!Array.isArray(parts) || parts.length > Math.ceil(size / PART_BYTES) - 1)
		throw Error('Invalid Cel parts');
	const keys = [key, ...parts];
	if (keys.some((part) => typeof part !== 'string' || !part.length)) throw Error('Invalid Cel parts');
	const rows = await Promise.all(keys.map((k) => tx.objectStore('cels').get([life, k])));
	const pixels = new Uint8Array(size);
	let start = 0;
	for (const cell of rows) {
		if (
			!cell ||
			cell.layerId !== layerId ||
			cell.frameId !== frameId ||
			!(cell.pixels instanceof Uint8Array) ||
			cell.pixels.length !== (parts.length ? Math.min(PART_BYTES, size - start) : size)
		)
			throw Error('Missing or mismatched Cel');
		pixels.set(cell.pixels, start);
		start += cell.pixels.length;
	}
	if (start !== size || (link.checksum !== undefined && link.checksum !== checksum(pixels)))
		throw Error('Damaged Cel');
	return { frameId, pixels };
}
